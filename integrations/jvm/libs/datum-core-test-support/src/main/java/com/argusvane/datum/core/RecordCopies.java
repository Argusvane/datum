package com.argusvane.datum.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.RecordComponent;
import java.time.Duration;
import java.util.Arrays;
import java.util.Objects;

/**
 * Checks the builder of a settings record, for every library that has settings records (datum-core-test-support, never
 * published). {@code toBuilder()} has a setter for each component, named as it is; a copy with nothing set, or with the
 * component's own value, equals the original; and a copy with a changed value holds it in that component and every other
 * component unchanged. A component without a setter, one the builder does not keep, or a {@code build()} that swaps two
 * arguments, fails here.
 */
public final class RecordCopies {

    private RecordCopies() {}

    /**
     * @param original a record with a builder (usually {@code defaults()})
     * @return how many components were changed by a value the record accepted (a value its constructor refuses is skipped)
     */
    public static int assertCopies(Object original) throws ReflectiveOperationException {
        Class<?> type = original.getClass();
        assertThat(type.isRecord()).as(type.getName() + " is a record").isTrue();
        assertSameComponents(original, build(builder(original)), null);
        int changed = 0;
        for (RecordComponent component : type.getRecordComponents()) {
            String name = component.getName();
            Object value = component.getAccessor().invoke(original);
            assertSameComponents(original, copy(original, component, value), null);
            if (value != null && value.getClass().isRecord() && hasBuilder(value.getClass())) {
                assertCopies(value);
            }
            Object other = alternative(component.getType(), value);
            if (other == null) {
                continue;
            }
            Object copy;
            try {
                copy = copy(original, component, other);
            } catch (InvocationTargetException refused) {
                continue;
            }
            assertThat(Objects.deepEquals(component.getAccessor().invoke(copy), other))
                    .as(type.getSimpleName() + "." + name + " holds the new value")
                    .isTrue();
            assertSameComponents(original, copy, name);
            changed++;
        }
        return changed;
    }

    private static Object builder(Object original) throws ReflectiveOperationException {
        return original.getClass().getMethod("toBuilder").invoke(original);
    }

    private static Object build(Object builder) throws ReflectiveOperationException {
        return builder.getClass().getMethod("build").invoke(builder);
    }

    private static Object copy(Object original, RecordComponent component, Object value)
            throws ReflectiveOperationException {
        Object builder = builder(original);
        return build(builder.getClass()
                .getMethod(component.getName(), component.getType())
                .invoke(builder, value));
    }

    private static boolean hasBuilder(Class<?> type) {
        return Arrays.stream(type.getMethods())
                .anyMatch(method -> method.getName().equals("toBuilder"));
    }

    private static void assertSameComponents(Object original, Object copy, String except)
            throws ReflectiveOperationException {
        for (RecordComponent component : original.getClass().getRecordComponents()) {
            if (component.getName().equals(except)) {
                continue;
            }
            assertThat(Objects.deepEquals(
                            component.getAccessor().invoke(copy),
                            component.getAccessor().invoke(original)))
                    .as(original.getClass().getSimpleName() + "." + component.getName() + " is kept")
                    .isTrue();
        }
    }

    private static Object alternative(Class<?> type, Object value) {
        if (type == boolean.class) {
            return !(Boolean) value;
        }
        if (type == int.class) {
            return (Integer) value + 1;
        }
        if (type == long.class) {
            return (Long) value + 1;
        }
        if (type == Long.class && value != null) {
            return (Long) value + 1;
        }
        if (type == Duration.class && value != null) {
            return ((Duration) value).plusSeconds(1);
        }
        return null;
    }
}
