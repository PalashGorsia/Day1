package com.aiagent.clinic.dto;

import com.aiagent.clinic.entity.Appointment;
import com.aiagent.clinic.entity.AppointmentStatus;
import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.DoctorAvailability;
import com.aiagent.dto.AuthDtos;
import com.fasterxml.jackson.annotation.JsonFormat;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

public final class ClinicDtos {
    private ClinicDtos() {
    }

    // ---------- Doctors ----------
    public record DoctorRequest(
            @NotBlank @Size(max = 120) String fullName,
            @NotBlank @Size(max = 100) String specialization,
            @NotNull @Min(0) @Max(70) Integer experienceYears,
            @NotNull @DecimalMin("0.00") @Digits(integer = 8, fraction = 2) BigDecimal consultationFee,
            @Size(max = 2000) String bio,
            @Email @Size(max = 255) String email,
            @Pattern(regexp = AuthDtos.PHONE_RULE, message = "Invalid phone number") String phone,
            Boolean active,
            @Valid List<AvailabilityRequest> availability) {
    }

    public record AvailabilityRequest(
            @NotNull @Min(1) @Max(7) Integer dayOfWeek,
            @NotNull @JsonFormat(pattern = "HH:mm") LocalTime startTime,
            @NotNull @JsonFormat(pattern = "HH:mm") LocalTime endTime,
            @Min(5) @Max(240) Integer slotMinutes) {
    }

    public record AvailabilityDto(Long id, int dayOfWeek, String dayName,
                                  @JsonFormat(pattern = "HH:mm") LocalTime startTime,
                                  @JsonFormat(pattern = "HH:mm") LocalTime endTime, int slotMinutes) {
        public static AvailabilityDto from(DoctorAvailability a) {
            return new AvailabilityDto(a.getId(), a.getDayOfWeek(), DayOfWeek.of(a.getDayOfWeek()).name(),
                    a.getStartTime(), a.getEndTime(), a.getSlotMinutes());
        }
    }

    public record DoctorDto(Long id, String fullName, String specialization, int experienceYears,
                            BigDecimal consultationFee, String bio, String email, String phone, boolean active,
                            List<AvailabilityDto> availability) {
        public static DoctorDto from(Doctor d) {
            return new DoctorDto(d.getId(), d.getFullName(), d.getSpecialization(), d.getExperienceYears(),
                    d.getConsultationFee(), d.getBio(), d.getEmail(), d.getPhone(), d.isActive(),
                    d.getAvailability().stream().map(AvailabilityDto::from).toList());
        }
    }

    // ---------- Slots ----------
    public record SlotDto(@JsonFormat(pattern = "HH:mm") LocalTime start, @JsonFormat(pattern = "HH:mm") LocalTime end) {
    }

    public record AvailableSlotsDto(Long doctorId, String doctorName, LocalDate date, String dayOfWeek,
                                    boolean worksThatDay, List<SlotDto> slots) {
    }

    // ---------- Appointments ----------
    public record PatientDetails(
            @NotBlank @Size(min = 2, max = 120) String fullName,
            @NotBlank @Pattern(regexp = AuthDtos.PHONE_RULE, message = "Invalid phone number") String phone,
            @Email @Size(max = 255) String email,
            @Past LocalDate dateOfBirth) {
    }

    public record BookAppointmentRequest(
            @NotNull @Valid PatientDetails patient,
            @NotNull Long doctorId,
            @NotNull LocalDate date,
            @NotNull @JsonFormat(pattern = "HH:mm") LocalTime time,
            @Size(max = 500) String reason) {
    }

    public record RescheduleRequest(@NotNull LocalDate newDate,
                                    @NotNull @JsonFormat(pattern = "HH:mm") LocalTime newTime) {
    }

    public record StatusUpdateRequest(@NotNull AppointmentStatus status) {
    }

    public record AppointmentDto(Long id, String appointmentCode, AppointmentStatus status,
                                 Long doctorId, String doctorName, String specialization, BigDecimal consultationFee,
                                 LocalDate date, @JsonFormat(pattern = "HH:mm") LocalTime startTime,
                                 @JsonFormat(pattern = "HH:mm") LocalTime endTime,
                                 String patientName, String patientPhone, String patientEmail, String reason,
                                 Instant createdAt, Instant updatedAt) {
        public static AppointmentDto from(Appointment a) {
            var d = a.getDoctor();
            var p = a.getPatient();
            return new AppointmentDto(a.getId(), a.getAppointmentCode(), a.getStatus(), d.getId(), d.getFullName(),
                    d.getSpecialization(), d.getConsultationFee(), a.getAppointmentDate(), a.getStartTime(),
                    a.getEndTime(), p.getFullName(), p.getPhone(), p.getEmail(), a.getReason(), a.getCreatedAt(),
                    a.getUpdatedAt());
        }
    }

    public record ClinicStatsDto(long doctors, long activeAppointments, long appointmentsToday) {
    }
}
