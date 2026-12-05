package com.argusvane.datum.sandbox.runtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.RunLog;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * A recheck while every validation slot is taken proves nothing either way: the runtime stays UP on its last proof and
 * says the recheck was not made. Load alone never takes a healthy runtime down (it used to: the busy warm-up read as a
 * wrong verdict, and the runtime stayed DOWN after the load had passed).
 */
class DatumSandboxRecheckUnderLoadTest {

    @Test
    void aRecheckUnderLoadKeepsAHealthyRuntimeUp() throws Exception {
        TestRuntime engine = new TestRuntime();
        ExecutorService callers = Executors.newCachedThreadPool();
        ProgramLimits one = ProgramLimits.builder()
                .validationConcurrency(1)
                .validationWait(0)
                .build();
        DatumSandbox runtime = DatumSandbox.builder()
                .runtime(engine)
                .store(Programs.packaged().store())
                .limits(one)
                .hostOptions(HostOptions.defaults())
                .settings(TestSettings.of("endive", true, 1, Duration.ofSeconds(1), 1, Duration.ZERO))
                .runLog(RunLog.slf4j())
                .build();
        try {
            runtime.start();
            assertThat(runtime.status().state()).isEqualTo(SandboxStatus.State.UP);
            ObjectNode context = TestRuntime.json(
                    "{\"formId\":\"contact\",\"form\":{\"id\":\"root\",\"type\":\"form\",\"configuration\":{},"
                            + "\"children\":{\"content\":[]}},\"values\":{},\"locale\":\"en\"}");
            engine.hold = new CountDownLatch(1);
            engine.holding = new CountDownLatch(1);
            // An ordinary submission holds the only slot while the operator rechecks.
            Future<?> busy = callers.submit(() -> runtime.sandbox().validate(context, List.of(), false));
            assertThat(engine.holding.await(5, TimeUnit.SECONDS)).isTrue();

            SandboxStatus during = runtime.recheck();
            assertThat(during.state()).isEqualTo(SandboxStatus.State.UP);
            assertThat(during.reason()).startsWith("Not rechecked:").contains("stays UP on its last proof");

            engine.hold.countDown();
            busy.get(5, TimeUnit.SECONDS);
            engine.hold = null;

            // The load has passed: runs answer, and the next recheck proves it again.
            assertThat(runtime.sandbox().validate(context, List.of(), false)).isNotNull();
            SandboxStatus after = runtime.recheck();
            assertThat(after.state()).isEqualTo(SandboxStatus.State.UP);
            assertThat(after.reason()).isNull();
        } finally {
            runtime.stop();
            callers.shutdownNow();
        }
    }
}
