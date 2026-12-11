package com.aiagent.clinic;

import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.DoctorAvailability;
import com.aiagent.clinic.repository.AppointmentRepository;
import com.aiagent.clinic.repository.DoctorAvailabilityRepository;
import com.aiagent.clinic.service.DoctorService;
import com.aiagent.clinic.service.SlotService;
import com.aiagent.clinic.service.SlotUnavailableException;
import com.aiagent.config.AppProperties;
import com.aiagent.exception.BadRequestException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.*;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.Mockito.*;

class SlotServiceTest {

    // Wednesday 2026-12-09 10:10 UTC
    final Clock clock = Clock.fixed(Instant.parse("2026-12-09T10:10:00Z"), ZoneOffset.UTC);
    final LocalDate today = LocalDate.of(2026, 12, 9);

    DoctorService doctorService = mock(DoctorService.class);
    DoctorAvailabilityRepository availabilityRepo = mock(DoctorAvailabilityRepository.class);
    AppointmentRepository appointmentRepo = mock(AppointmentRepository.class);
    SlotService service;

    @BeforeEach
    void setUp() {
        var props = new AppProperties(null, null, null, null, new AppProperties.Clinic("Test Clinic", 60), null);
        service = new SlotService(doctorService, availabilityRepo, appointmentRepo, props, clock);
        Doctor d = new Doctor();
        d.setFullName("Dr. Unit");
        d.setActive(true);
        d.setConsultationFee(BigDecimal.TEN);
        when(doctorService.find(1L)).thenReturn(d);

        DoctorAvailability w = new DoctorAvailability();
        w.setDayOfWeek((short) 3);
        w.setStartTime(LocalTime.of(9, 0));
        w.setEndTime(LocalTime.of(11, 0));
        w.setSlotMinutes(20);
        when(availabilityRepo.findByDoctorIdAndDayOfWeekOrderByStartTime(anyLong(), anyShort())).thenReturn(List.of(w));
        when(appointmentRepo.findBookedStartTimes(anyLong(), any())).thenReturn(List.of(LocalTime.of(10, 40)));
    }

    @Test
    void excludesPastAndBookedSlotsToday() {
        var slots = service.availableSlots(1L, today).slots();
        // 9:00..10:40 in 20-min steps; past (<= 10:10) and booked 10:40 removed -> only 10:20
        assertThat(slots).extracting(s -> s.start().toString()).containsExactly("10:20");
    }

    @Test
    void futureDayHasAllFreeSlots() {
        var slots = service.availableSlots(1L, today.plusDays(7)).slots();
        assertThat(slots).extracting(s -> s.start().toString())
                .containsExactly("09:00", "09:20", "09:40", "10:00", "10:20");
    }

    @Test
    void rejectsPastAndTooFarDates() {
        assertThatThrownBy(() -> service.availableSlots(1L, today.minusDays(1))).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> service.availableSlots(1L, today.plusDays(61))).isInstanceOf(BadRequestException.class);
    }

    @Test
    void requireFreeSlotRejectsUnknownTimes() {
        assertThat(service.requireFreeSlot(1L, today.plusDays(7), LocalTime.of(9, 20)).end())
                .isEqualTo(LocalTime.of(9, 40));
        assertThatThrownBy(() -> service.requireFreeSlot(1L, today.plusDays(7), LocalTime.of(9, 10)))
                .isInstanceOf(SlotUnavailableException.class);
    }
}
