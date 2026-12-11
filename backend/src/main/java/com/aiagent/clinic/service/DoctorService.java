package com.aiagent.clinic.service;

import com.aiagent.clinic.dto.ClinicDtos.*;
import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.DoctorAvailability;
import com.aiagent.clinic.repository.AppointmentRepository;
import com.aiagent.clinic.repository.DoctorRepository;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.ConflictException;
import com.aiagent.exception.NotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;

@Service
@RequiredArgsConstructor
public class DoctorService {

    private final DoctorRepository doctorRepository;
    private final AppointmentRepository appointmentRepository;
    private final Clock clock;

    @Transactional(readOnly = true)
    public List<DoctorDto> search(String specialization, String q, boolean activeOnly) {
        return doctorRepository.search(blankToNull(specialization), blankToNull(q), activeOnly).stream()
                .map(DoctorDto::from).toList();
    }

    @Transactional(readOnly = true)
    public List<String> specializations() {
        return doctorRepository.findActiveSpecializations();
    }

    @Transactional(readOnly = true)
    public DoctorDto get(Long id) {
        return DoctorDto.from(find(id));
    }

    @Transactional
    public DoctorDto create(DoctorRequest req) {
        if (req.email() != null && !req.email().isBlank() && doctorRepository.existsByEmailIgnoreCase(req.email())) {
            throw new ConflictException("A doctor with this email already exists");
        }
        Doctor d = new Doctor();
        apply(d, req);
        return DoctorDto.from(doctorRepository.save(d));
    }

    @Transactional
    public DoctorDto update(Long id, DoctorRequest req) {
        Doctor d = find(id);
        if (req.email() != null && !req.email().isBlank() && !req.email().equalsIgnoreCase(d.getEmail())
                && doctorRepository.existsByEmailIgnoreCase(req.email())) {
            throw new ConflictException("A doctor with this email already exists");
        }
        apply(d, req);
        return DoctorDto.from(doctorRepository.saveAndFlush(d));
    }

    /** Replaces the weekly schedule of a doctor. */
    @Transactional
    public DoctorDto replaceAvailability(Long id, List<AvailabilityRequest> availability) {
        Doctor d = find(id);
        setAvailability(d, availability);
        return DoctorDto.from(doctorRepository.saveAndFlush(d));
    }

    /**
     * Deletes a doctor that has no appointment history. A doctor with history is deactivated instead
     * (keeps appointment records intact); a doctor with upcoming bookings cannot be removed.
     *
     * @return true when hard-deleted, false when deactivated
     */
    @Transactional
    public boolean delete(Long id) {
        Doctor d = find(id);
        long upcoming = appointmentRepository.countUpcomingActive(id, LocalDate.now(clock));
        if (upcoming > 0) {
            throw new ConflictException("Doctor has " + upcoming
                    + " upcoming appointment(s). Cancel or reschedule them first.");
        }
        if (appointmentRepository.existsByDoctorId(id)) {
            d.setActive(false);
            return false;
        }
        doctorRepository.delete(d);
        return true;
    }

    public Doctor find(Long id) {
        return doctorRepository.findById(id).orElseThrow(() -> new NotFoundException("Doctor not found: " + id));
    }

    private void apply(Doctor d, DoctorRequest req) {
        d.setFullName(req.fullName().trim());
        d.setSpecialization(req.specialization().trim());
        d.setExperienceYears(req.experienceYears());
        d.setConsultationFee(req.consultationFee());
        d.setBio(blankToNull(req.bio()));
        d.setEmail(blankToNull(req.email()));
        d.setPhone(blankToNull(req.phone()));
        if (req.active() != null) {
            d.setActive(req.active());
        }
        if (req.availability() != null) {
            setAvailability(d, req.availability());
        }
    }

    private void setAvailability(Doctor d, List<AvailabilityRequest> rows) {
        validateNoOverlap(rows);
        d.getAvailability().clear();
        // Flush the removals before inserting so the (doctor, day, start) unique constraint is not hit.
        if (d.getId() != null) {
            doctorRepository.saveAndFlush(d);
        }
        for (AvailabilityRequest r : rows) {
            DoctorAvailability a = new DoctorAvailability();
            a.setDoctor(d);
            a.setDayOfWeek(r.dayOfWeek().shortValue());
            a.setStartTime(r.startTime());
            a.setEndTime(r.endTime());
            a.setSlotMinutes(r.slotMinutes() == null ? 30 : r.slotMinutes());
            d.getAvailability().add(a);
        }
    }

    static void validateNoOverlap(List<AvailabilityRequest> rows) {
        for (int i = 0; i < rows.size(); i++) {
            AvailabilityRequest a = rows.get(i);
            if (!a.endTime().isAfter(a.startTime())) {
                throw new BadRequestException("Availability end time must be after start time");
            }
            for (int j = i + 1; j < rows.size(); j++) {
                AvailabilityRequest b = rows.get(j);
                if (a.dayOfWeek().equals(b.dayOfWeek()) && a.startTime().isBefore(b.endTime())
                        && b.startTime().isBefore(a.endTime())) {
                    throw new BadRequestException("Availability windows overlap on day " + a.dayOfWeek());
                }
            }
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
