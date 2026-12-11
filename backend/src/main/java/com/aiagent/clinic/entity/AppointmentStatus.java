package com.aiagent.clinic.entity;

public enum AppointmentStatus {
    BOOKED, RESCHEDULED, CANCELLED, COMPLETED;

    public boolean isActive() {
        return this == BOOKED || this == RESCHEDULED;
    }
}
