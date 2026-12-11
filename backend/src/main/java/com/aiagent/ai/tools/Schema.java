package com.aiagent.ai.tools;

import java.util.*;

/** Tiny builder for JSON-schema tool parameter definitions. */
public final class Schema {
    private Schema() {
    }

    public static Obj object() {
        return new Obj();
    }

    public static Map<String, Object> string(String description) {
        return Map.of("type", "string", "description", description);
    }

    public static Map<String, Object> integer(String description) {
        return Map.of("type", "integer", "description", description);
    }

    public static Map<String, Object> number(String description) {
        return Map.of("type", "number", "description", description);
    }

    public static Map<String, Object> enumOf(String description, String... values) {
        return Map.of("type", "string", "description", description, "enum", List.of(values));
    }

    public static Map<String, Object> arrayOf(String description, Map<String, Object> items) {
        return Map.of("type", "array", "description", description, "items", items);
    }

    public static final class Obj {
        private final Map<String, Object> props = new LinkedHashMap<>();
        private final List<String> required = new ArrayList<>();
        private String description;

        public Obj prop(String name, Map<String, Object> schema) {
            props.put(name, schema);
            return this;
        }

        public Obj required(String... names) {
            required.addAll(List.of(names));
            return this;
        }

        public Obj description(String d) {
            this.description = d;
            return this;
        }

        public Map<String, Object> build() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("type", "object");
            if (description != null) {
                m.put("description", description);
            }
            m.put("properties", props);
            m.put("required", required);
            return m;
        }
    }
}
