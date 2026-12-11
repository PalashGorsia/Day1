package com.aiagent.clinic.controller;

import com.aiagent.clinic.dto.ClinicDtos.*;
import com.aiagent.clinic.service.DoctorService;
import com.aiagent.clinic.service.SlotService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/clinic/doctors")
@RequiredArgsConstructor
public class DoctorController {

    private final DoctorService doctorService;
    private final SlotService slotService;

    @GetMapping
    public List<DoctorDto> list(@RequestParam(required = false) String specialization,
                                @RequestParam(required = false) String q,
                                @RequestParam(defaultValue = "true") boolean activeOnly) {
        return doctorService.search(specialization, q, activeOnly);
    }

    @GetMapping("/specializations")
    public List<String> specializations() {
        return doctorService.specializations();
    }

    @GetMapping("/{id}")
    public DoctorDto get(@PathVariable Long id) {
        return doctorService.get(id);
    }

    @GetMapping("/{id}/slots")
    public AvailableSlotsDto slots(@PathVariable Long id,
                                   @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return slotService.availableSlots(id, date);
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    @ResponseStatus(HttpStatus.CREATED)
    public DoctorDto create(@Valid @RequestBody DoctorRequest req) {
        return doctorService.create(req);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public DoctorDto update(@PathVariable Long id, @Valid @RequestBody DoctorRequest req) {
        return doctorService.update(id, req);
    }

    @PutMapping("/{id}/availability")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public DoctorDto replaceAvailability(@PathVariable Long id,
                                         @Valid @RequestBody List<@Valid AvailabilityRequest> availability) {
        return doctorService.replaceAvailability(id, availability);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ResponseEntity<Map<String, Object>> delete(@PathVariable Long id) {
        boolean deleted = doctorService.delete(id);
        return ResponseEntity.ok(Map.of("deleted", deleted, "deactivated", !deleted,
                "message", deleted ? "Doctor deleted" : "Doctor has appointment history and was deactivated instead"));
    }
}
