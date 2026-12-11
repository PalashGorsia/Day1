package com.aiagent.florist.entity;

import java.time.LocalTime;

public enum DeliverySlot {
    MORNING(LocalTime.of(9, 0), LocalTime.of(12, 0)),
    AFTERNOON(LocalTime.of(12, 0), LocalTime.of(16, 0)),
    EVENING(LocalTime.of(16, 0), LocalTime.of(20, 0));

    private final LocalTime start;
    private final LocalTime end;

    DeliverySlot(LocalTime start, LocalTime end) {
        this.start = start;
        this.end = end;
    }

    public LocalTime start() {
        return start;
    }

    public LocalTime end() {
        return end;
    }

    public String label() {
        return name().charAt(0) + name().substring(1).toLowerCase() + " (" + start + "–" + end + ")";
    }
}
