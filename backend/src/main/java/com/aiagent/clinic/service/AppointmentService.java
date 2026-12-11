package com.aiagent.clinic.service;

import com.aiagent.clinic.dto.ClinicDtos.*;
import com.aiagent.clinic.entity.Appointment;
import com.aiagent.clinic.entity.AppointmentStatus;
import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.Patient;
import com.aiagent.clinic.repository.AppointmentRepository;
import com.aiagent.clinic.repository.DoctorRepository;
import com.aiagent.clinic.repository.PatientRepository;
import com.aiagent.dto.PageResponse;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.repository.UserRepository;
import com.aiagent.security.AppUserPrincipal;
import com.aiagent.service.ReferenceCodeGenerator;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;

@Service
@RequiredArgsConstructor
public class AppointmentService {

    private static final List<AppointmentStatus> ACTIVE = List.of(AppointmentStatus.BOOKED, AppointmentStatus.RESCHEDULED);

    private final AppointmentRepository appointmentRepository;
    private final PatientRepository patientRepository;
    private final DoctorRepository doctorRepository;
    private final UserRepository userRepository;
    private final DoctorService doctorService;
    private final SlotService slotService;
    private final ReferenceCodeGenerator codeGenerator;
    private final Clock clock;

    @Transactional
    public AppointmentDto book(AppUserPrincipal actor, BookAppointmentRequest req) {
        Doctor doctor = doctorService.find(req.doctorId());
        SlotDto slot = slotService.requireFreeSlot(doctor.getId(), req.date(), req.time());

        Appointment a = new Appointment();
        a.setAppointmentCode(codeGenerator.generate("APT", appointmentRepository::existsByAppointmentCode));
        a.setDoctor(doctor);
        a.setPatient(findOrCreatePatient(actor, req.patient()));
        a.setBookedBy(userRepository.getReferenceById(actor.id()));
        a.setAppointmentDate(req.date());
        a.setStartTime(slot.start());
        a.setEndTime(slot.end());
        a.setStatus(AppointmentStatus.BOOKED);
        a.setReason(req.reason() == null || req.reason().isBlank() ? null : req.reason().trim());
        return AppointmentDto.from(saveGuardingDoubleBooking(a));
    }

    @Transactional
    public AppointmentDto reschedule(AppUserPrincipal actor, String code, RescheduleRequest req) {
        Appointment a = findAccessible(actor, code);
        requireChangeable(a, "rescheduled");
        if (a.getAppointmentDate().equals(req.newDate()) && a.getStartTime().equals(req.newTime())) {
            throw new BadRequestException("The new date and time are the same as the current appointment");
        }
        SlotDto slot = slotService.requireFreeSlot(a.getDoctor().getId(), req.newDate(), req.newTime());
        a.setAppointmentDate(req.newDate());
        a.setStartTime(slot.start());
        a.setEndTime(slot.end());
        a.setStatus(AppointmentStatus.RESCHEDULED);
        return AppointmentDto.from(saveGuardingDoubleBooking(a));
    }

    @Transactional
    public AppointmentDto cancel(AppUserPrincipal actor, String code) {
        Appointment a = findAccessible(actor, code);
        requireChangeable(a, "cancelled");
        a.setStatus(AppointmentStatus.CANCELLED);
        return AppointmentDto.from(a);
    }

    /** Staff-only status transitions (e.g. mark as completed). */
    @Transactional
    public AppointmentDto updateStatus(String code, AppointmentStatus status) {
        Appointment a = appointmentRepository.findByAppointmentCodeIgnoreCase(code)
                .orElseThrow(() -> notFound(code));
        if (a.getStatus() == AppointmentStatus.CANCELLED && status != AppointmentStatus.CANCELLED) {
            throw new BadRequestException("A cancelled appointment cannot be re-activated; book a new one instead");
        }
        a.setStatus(status);
        return AppointmentDto.from(a);
    }

    @Transactional(readOnly = true)
    public AppointmentDto get(AppUserPrincipal actor, String code) {
        return AppointmentDto.from(findAccessible(actor, code));
    }

    @Transactional(readOnly = true)
    public PageResponse<AppointmentDto> search(AppUserPrincipal actor, Long doctorId, AppointmentStatus status,
                                               LocalDate from, LocalDate to, Pageable pageable) {
        Long userFilter = actor.isStaffOrAdmin() ? null : actor.id();
        return PageResponse.of(appointmentRepository.search(userFilter, doctorId, status, from, to, pageable),
                AppointmentDto::from);
    }

    @Transactional(readOnly = true)
    public List<AppointmentDto> upcomingForUser(Long userId) {
        return appointmentRepository.findUpcomingForUser(userId, LocalDate.now(clock)).stream()
                .map(AppointmentDto::from).toList();
    }

    @Transactional(readOnly = true)
    public ClinicStatsDto stats() {
        return new ClinicStatsDto(doctorRepository.count(), appointmentRepository.countByStatusIn(ACTIVE),
                appointmentRepository.countByAppointmentDateAndStatusIn(LocalDate.now(clock), ACTIVE));
    }

    /** Customers may only access appointments they booked; others are reported as not found. */
    private Appointment findAccessible(AppUserPrincipal actor, String code) {
        if (code == null || code.isBlank()) {
            throw new BadRequestException("Appointment ID is required");
        }
        Appointment a = appointmentRepository.findByAppointmentCodeIgnoreCase(code.trim())
                .orElseThrow(() -> notFound(code));
        boolean owner = a.getBookedBy() != null && a.getBookedBy().getId().equals(actor.id());
        if (!owner && !actor.isStaffOrAdmin()) {
            throw notFound(code);
        }
        return a;
    }

    private void requireChangeable(Appointment a, String verb) {
        if (!a.getStatus().isActive()) {
            throw new BadRequestException("Appointment " + a.getAppointmentCode() + " is "
                    + a.getStatus().name().toLowerCase(Locale.ROOT) + " and cannot be " + verb);
        }
        if (!LocalDateTime.of(a.getAppointmentDate(), a.getStartTime()).isAfter(LocalDateTime.now(clock))) {
            throw new BadRequestException("Appointment " + a.getAppointmentCode()
                    + " has already started or passed and cannot be " + verb);
        }
    }

    private Appointment saveGuardingDoubleBooking(Appointment a) {
        try {
            return appointmentRepository.saveAndFlush(a);
        } catch (DataIntegrityViolationException e) {
            // Unique partial index ux_appointments_active_slot: someone else took the slot concurrently.
            throw new SlotUnavailableException("That slot was just booked by someone else. Please choose another time.");
        }
    }

    private Patient findOrCreatePatient(AppUserPrincipal actor, PatientDetails details) {
        String name = details.fullName().trim();
        String phone = details.phone().trim();
        Patient p = patientRepository.findFirstByUserIdAndPhoneAndFullNameIgnoreCase(actor.id(), phone, name)
                .orElseGet(Patient::new);
        if (p.getId() == null) {
            p.setUser(userRepository.getReferenceById(actor.id()));
            p.setFullName(name);
            p.setPhone(phone);
        }
        if (details.email() != null && !details.email().isBlank()) {
            p.setEmail(details.email().trim());
        }
        if (details.dateOfBirth() != null) {
            p.setDateOfBirth(details.dateOfBirth());
        }
        return patientRepository.save(p);
    }

    private static NotFoundException notFound(String code) {
        return new NotFoundException("Appointment " + code + " was not found");
    }
}
