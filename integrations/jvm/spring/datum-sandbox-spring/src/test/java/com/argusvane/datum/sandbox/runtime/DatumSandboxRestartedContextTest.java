package com.argusvane.datum.sandbox.runtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.spring.DatumSandboxLifecycle;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.TestContextManager;

/**
 * A context stopped or paused and brought back, by hand and by Spring's test context cache, starts its sandbox again. In the
 * library test's package, to build the runtime from the library's test helpers (datum-sandbox-test-support).
 */
class DatumSandboxRestartedContextTest {

    @Configuration(proxyBeanMethods = false)
    static class SandboxConfiguration {

        @Bean
        DatumSandbox runtime() {
            return DatumSandbox.builder()
                    .runtime(new TestRuntime())
                    .store(Programs.packaged().store())
                    .limits(ProgramLimits.defaults())
                    .settings(TestSettings.of("endive", true, 1, Duration.ofSeconds(1), 1, Duration.ZERO))
                    .build();
        }

        @Bean
        DatumSandboxLifecycle lifecycle(DatumSandbox runtime) {
            return new DatumSandboxLifecycle(runtime);
        }
    }

    @Test
    void aContextStoppedOrPausedStartsItsSandboxAgain() {
        try (var context = new AnnotationConfigApplicationContext(SandboxConfiguration.class)) {
            DatumSandbox sandbox = context.getBean(DatumSandbox.class);
            assertThat(sandbox.status().isUp()).isTrue();

            context.stop();
            assertThat(sandbox.isRunning()).isFalse();
            context.start();
            assertThat(sandbox.status().isUp()).isTrue();

            context.pause();
            assertThat(sandbox.isRunning()).isFalse();
            context.restart();
            assertThat(sandbox.status().isUp()).isTrue();
        }
    }

    @ContextConfiguration(classes = SandboxConfiguration.class)
    static class First {}

    @Configuration(proxyBeanMethods = false)
    static class OtherConfiguration {}

    @ContextConfiguration(classes = OtherConfiguration.class)
    static class Second {}

    @ContextConfiguration(classes = SandboxConfiguration.class)
    static class Third {}

    /** Two cached contexts, the first used again: the cache pauses a context while the tests of another one run. */
    @Test
    void aCachedTestContextUsedAgainStartsItsSandboxAgain() throws Exception {
        TestContextManager first = new TestContextManager(First.class);
        ApplicationContext cached = first.getTestContext().getApplicationContext();
        DatumSandbox sandbox = cached.getBean(DatumSandbox.class);
        first.afterTestClass();

        TestContextManager second = new TestContextManager(Second.class);
        assertThat(second.getTestContext().getApplicationContext()).isNotSameAs(cached);
        assertThat(sandbox.isRunning())
                .as("the cache pauses the context no test uses")
                .isFalse();
        second.afterTestClass();

        TestContextManager third = new TestContextManager(Third.class);
        assertThat(third.getTestContext().getApplicationContext()).isSameAs(cached);
        assertThat(sandbox.status().isUp()).isTrue();
        third.afterTestClass();
    }
}
