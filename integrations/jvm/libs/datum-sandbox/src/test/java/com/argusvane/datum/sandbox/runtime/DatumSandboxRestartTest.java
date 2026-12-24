package com.argusvane.datum.sandbox.runtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.events.SandboxReadyEvent;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import com.argusvane.datum.sandbox.wasi.GuestRun;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/** A sandbox started again: after a stop, after a start that failed, under load, and never after a close. */
class DatumSandboxRestartTest {

    private final TestRuntime engine = new TestRuntime();
    private final List<Object> events = Collections.synchronizedList(new ArrayList<>());
    private final ExecutorService callers = Executors.newCachedThreadPool();
    private DatumSandbox runtime;

    @AfterEach
    void tearDown() {
        if (runtime != null) {
            runtime.close();
        }
        callers.shutdownNow();
    }

    private DatumSandbox runtime(GuestRuntime delegate, boolean failFast, int slots, Duration grace) {
        runtime = DatumSandbox.builder()
                .runtime(delegate)
                .store(Programs.packaged().store())
                .limits(ProgramLimits.builder().validationConcurrency(slots).build())
                .settings(TestSettings.of("endive", failFast, 1, grace, 1, Duration.ZERO))
                .events(events::add)
                .build();
        return runtime;
    }

    private static ObjectNode context(String name) {
        ObjectNode context = TestRuntime.json(
                "{\"formId\":\"contact\",\"form\":{\"id\":\"root\",\"type\":\"form\",\"configuration\":{},\"children\":{\"content\":[]}},"
                        + "\"values\":{},\"locale\":\"en\"}");
        ((ObjectNode) context.get("values")).put("name", name);
        return context;
    }

    /** The name the answer to a validation of {@code name} carries back: another caller's would show as another name. */
    private static String answered(Sandbox sandbox, String name) {
        return sandbox.validate(context(name), List.of(), false)
                .outcome()
                .path("values")
                .path("name")
                .asString("");
    }

    @Test
    void aStoppedSandboxStartsAgainProvesItsProgramsAgainAndAnswers() {
        DatumSandbox sandbox = runtime(engine, true, 2, Duration.ofSeconds(1));
        for (int start = 1; start <= 3; start++) {
            sandbox.start();
            assertThat(sandbox.status().state()).as("start " + start).isEqualTo(SandboxStatus.State.UP);
            assertThat(engine.sandboxProbes()).isEqualTo(start);
            assertThat(answered(sandbox.sandbox(), "start " + start)).isEqualTo("start " + start);
            sandbox.stop();
            assertThat(sandbox.isRunning()).isFalse();
            assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.STOPPED);
            assertThatThrownBy(sandbox::sandbox).isInstanceOf(ProgramUnavailableException.class);
        }
        assertThat(events).hasSize(3).allMatch(SandboxReadyEvent.class::isInstance);
    }

    @Test
    void aStartThatFailedCanBeTriedAgain() {
        engine.sandboxProbeFails = true;
        DatumSandbox sandbox = runtime(engine, true, 2, Duration.ofSeconds(1));
        assertThatThrownBy(sandbox::start)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("abi_mismatch");
        assertThat(sandbox.isRunning()).isFalse();

        engine.sandboxProbeFails = false;
        sandbox.start();
        assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.UP);
        assertThat(answered(sandbox.sandbox(), "Ada")).isEqualTo("Ada");
    }

    /** With a caller's own engine too, which the close leaves open, and whatever fail-fast says. */
    @Test
    void aClosedSandboxNeverStartsAgain() {
        for (boolean failFast : new boolean[] {true, false}) {
            TestRuntime own = new TestRuntime();
            DatumSandbox sandbox = runtime(own, failFast, 2, Duration.ofSeconds(1));
            sandbox.start();
            sandbox.close();
            assertThatThrownBy(sandbox::start)
                    .as("fail-fast " + failFast)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("it was closed");
            assertThat(sandbox.isRunning()).isFalse();
            assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.STOPPED);
            assertThat(own.sandboxProbes())
                    .as("nothing is proved after a close")
                    .isEqualTo(1);
        }
    }

    /**
     * A guest that ignores the cancel of a stop is still alive when the next start comes: it counts as stuck, so the slots'
     * bound on live guests holds across the restart.
     */
    @Test
    void aGuestThatOutlivesTheStopCountsAsStuckInTheNextStart() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inGuest = new CountDownLatch(1);
        AtomicBoolean deaf = new AtomicBoolean();
        GuestRuntime stubborn = new GuestRuntime() {
            @Override
            public RunOutput run(GuestRun run) {
                if (deaf.get()) {
                    inGuest.countDown();
                    while (release.getCount() > 0) {
                        try {
                            release.await();
                        } catch (InterruptedException e) {
                            // Deaf to the cancel.
                        }
                    }
                }
                return engine.run(run);
            }

            @Override
            public EngineInfo engineInfo() {
                return engine.engineInfo();
            }
        };
        DatumSandbox sandbox = runtime(stubborn, true, 1, Duration.ZERO);
        sandbox.start();
        sandbox.timeouts(Duration.ofSeconds(30), Duration.ofMillis(100));
        deaf.set(true);
        Future<?> hanging = callers.submit(() -> answered(sandbox.sandbox(), "Ada"));
        try {
            assertThat(inGuest.await(5, TimeUnit.SECONDS)).isTrue();
            deaf.set(false);
            sandbox.stop();
            assertThatThrownBy(() -> hanging.get(5, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(SandboxException.class)
                    .satisfies(e -> assertThat(((SandboxException) e.getCause()).reason())
                            .isEqualTo(SandboxException.Reason.INTERRUPTED));
            sandbox.start();
            assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.UP);
            assertThat(sandbox.stuckRuns()).isEqualTo(1);
        } finally {
            release.countDown();
        }
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (sandbox.stuckRuns() > 0 && System.nanoTime() < deadline) {
            Thread.sleep(5);
        }
        assertThat(sandbox.stuckRuns()).isZero();
    }

    /**
     * Callers that never pause while the sandbox stops and starts under them: each run is answered with its own caller's
     * values, or refused as interrupted or unavailable, and nothing is left behind. Bounded by its rounds, not by a clock.
     */
    @Test
    void runsRacingAStopAreRefusedAndNeverAnsweredWithAnothersAnswer() throws Exception {
        int slots = 4;
        DatumSandbox sandbox = runtime(engine, true, slots, Duration.ofMillis(20));
        sandbox.start();
        Sandbox held = sandbox.sandbox();
        AtomicBoolean done = new AtomicBoolean();
        AtomicInteger answers = new AtomicInteger();
        List<Future<?>> running = new ArrayList<>();
        for (int caller = 0; caller < slots; caller++) {
            String prefix = "caller " + caller + " run ";
            running.add(callers.submit(() -> {
                for (int run = 0; !done.get(); run++) {
                    try {
                        // One held from the first start on, as a caller between two starts has it.
                        assertThat(answered(held, prefix + run)).isEqualTo(prefix + run);
                        answers.incrementAndGet();
                    } catch (SandboxException e) {
                        assertThat(e.reason()).isEqualTo(SandboxException.Reason.INTERRUPTED);
                        Thread.onSpinWait();
                    }
                }
            }));
        }
        try {
            for (int round = 0; round < 25; round++) {
                int before = answers.get();
                while (answers.get() == before && running.stream().noneMatch(Future::isDone)) {
                    Thread.sleep(1);
                }
                sandbox.stop();
                assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.STOPPED);
                sandbox.start();
                assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.UP);
            }
        } finally {
            done.set(true);
        }
        for (Future<?> one : running) {
            one.get(10, TimeUnit.SECONDS);
        }
        SandboxStatus status = sandbox.status();
        assertThat(status.inFlight()).isZero();
        assertThat(status.stuckRuns()).isZero();
        assertThat(status.validationSlotsFree()).isEqualTo(slots);
        assertThat(answered(sandbox.sandbox(), "after")).isEqualTo("after");
    }
}
