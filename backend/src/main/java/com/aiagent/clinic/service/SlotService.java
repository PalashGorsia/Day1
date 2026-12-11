package com.aiagent.clinic.service;

import com.aiagent.clinic.dto.ClinicDtos.AvailableSlotsDto;
import com.aiagent.clinic.dto.ClinicDtos.SlotDto;
import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.DoctorAvailability;
import com.aiagent.clinic.repository.AppointmentRepository;
import com.aiagent.clinic.repository.DoctorAvailabilityRepository;
import com.aiagent.config.AppProperties;
import com.aiagent.exception.BadRequestException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Computes bookable slots from a doctor's weekly availability minus existing (non-cancelled) appointments. */
@Service
@RequiredArgsConstructor
public class SlotService {

    private final DoctorService doctorService;
    private final DoctorAvailabilityRepository availabilityRepository;
    private final AppointmentRepository appointmentRepository;
    private final AppProperties props;
    private final Clock clock;

    @Transactional(readOnly = true)
    public AvailableSlotsDto availableSlots(Long doctorId, LocalDate date) {
        Doctor doctor = doctorService.find(doctorId);
        validateBookableDate(date);
        if (!doctor.isActive()) {
            throw new BadRequestException("Doctor " + doctor.getFullName() + " is not currently accepting appointments");
        }
        List<DoctorAvailability> windows = availabilityRepository
                .findByDoctorIdAndDayOfWeekOrderByStartTime(doctorId, (short) date.getDayOfWeek().getValue());
        Set<LocalTime> booked = new HashSet<>(appointmentRepository.findBookedStartTimes(doctorId, date));
        LocalDate today = LocalDate.now(clock);
        LocalTime now = LocalTime.now(clock);

        List<SlotDto> slots = new ArrayList<>();
        for (DoctorAvailability w : windows) {
            LocalTime t = w.getStartTime();
            while (true) {
                LocalTime end = t.plusMinutes(w.getSlotMinutes());
                // stop when the slot would overrun the window (or wrap past midnight)
                if (end.isAfter(w.getEndTime()) || !end.isAfter(t)) {
                    break;
                }
                boolean inPast = date.equals(today) && !t.isAfter(now);
                if (!inPast && !booked.contains(t)) {
                    slots.add(new SlotDto(t, end));
                }
                t = end;
            }
        }
        return new AvailableSlotsDto(doctorId, doctor.getFullName(), date, date.getDayOfWeek().name(),
                !windows.isEmpty(), slots);
    }

    /** Finds the slot starting exactly at {@code time}, if it is currently free. */
    @Transactional(readOnly = true)
    public SlotDto requireFreeSlot(Long doctorId, LocalDate date, LocalTime time) {
        AvailableSlotsDto available = availableSlots(doctorId, date);
        return available.slots().stream()
                .filter(s -> s.start().equals(time.withSecond(0).withNano(0)))
                .findFirst()
                .orElseThrow(() -> new SlotUnavailableException(available.worksThatDay()
                        ? "The " + time + " slot on " + date + " is not available. "
                          + (available.slots().isEmpty() ? "There are no free slots that day."
                          : "Free slots that day: " + available.slots().stream().map(s -> s.start().toString()).toList())
                        : available.doctorName() + " does not work on " + date.getDayOfWeek() + "s."));
    }

    void validateBookableDate(LocalDate date) {
        LocalDate today = LocalDate.now(clock);
        if (date.isBefore(today)) {
            throw new BadRequestException("Date " + date + " is in the past (today is " + today + ")");
        }
        int window = props.clinic().bookingWindowDays();
        if (date.isAfter(today.plusDays(window))) {
            throw new BadRequestException("Appointments can only be booked up to " + window + " days ahead");
        }
    }
}
