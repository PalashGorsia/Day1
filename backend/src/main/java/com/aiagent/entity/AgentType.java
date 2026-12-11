package com.aiagent.entity;

import java.util.Locale;

public enum AgentType {
    CLINIC, FLORIST;

    public static AgentType fromPath(String value) {
        try {
            return AgentType.valueOf(value.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new com.aiagent.exception.NotFoundException("Unknown agent: " + value);
        }
    }
}
