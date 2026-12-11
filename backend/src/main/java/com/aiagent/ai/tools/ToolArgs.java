package com.aiagent.ai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;

/** Typed, validating accessors for tool-call arguments. */
public final class ToolArgs {

    private final JsonNode node;

    public ToolArgs(JsonNode node) {
        this.node = node == null ? com.fasterxml.jackson.databind.node.NullNode.getInstance() : node;
    }

    public JsonNode raw() {
        return node;
    }

    public boolean has(String field) {
        JsonNode v = node.get(field);
        return v != null && !v.isNull() && !(v.isTextual() && v.asText().isBlank());
    }

    public ToolArgs object(String field) {
        JsonNode v = node.get(field);
        if (v == null || !v.isObject()) {
            throw new ToolArgumentException("'" + field + "' must be an object");
        }
        return new ToolArgs(v);
    }

    public String string(String field) {
        if (!has(field)) {
            throw new ToolArgumentException("'" + field + "' is required");
        }
        return node.get(field).asText().trim();
    }

    public String optString(String field) {
        return has(field) ? node.get(field).asText().trim() : null;
    }

    public long longValue(String field) {
        if (!has(field)) {
            throw new ToolArgumentException("'" + field + "' is required");
        }
        JsonNode v = node.get(field);
        try {
            return v.isNumber() ? v.asLong() : Long.parseLong(v.asText().trim().replace("#", ""));
        } catch (NumberFormatException e) {
            throw new ToolArgumentException("'" + field + "' must be a numeric id");
        }
    }

    public Integer optInt(String field) {
        if (!has(field)) {
            return null;
        }
        try {
            return Integer.parseInt(node.get(field).asText().trim());
        } catch (NumberFormatException e) {
            throw new ToolArgumentException("'" + field + "' must be an integer");
        }
    }

    public BigDecimal optDecimal(String field) {
        if (!has(field)) {
            return null;
        }
        try {
            return new BigDecimal(node.get(field).asText().trim().replaceAll("[^0-9.]", ""));
        } catch (NumberFormatException e) {
            throw new ToolArgumentException("'" + field + "' must be a number");
        }
    }

    public LocalDate date(String field) {
        try {
            return LocalDate.parse(string(field));
        } catch (DateTimeParseException e) {
            throw new ToolArgumentException("'" + field + "' must be an ISO date like 2026-03-14");
        }
    }

    public LocalTime time(String field) {
        String v = string(field);
        try {
            return LocalTime.parse(v.length() == 4 ? "0" + v : v).withSecond(0).withNano(0);
        } catch (DateTimeParseException e) {
            throw new ToolArgumentException("'" + field + "' must be a 24-hour time like 14:30");
        }
    }
}
