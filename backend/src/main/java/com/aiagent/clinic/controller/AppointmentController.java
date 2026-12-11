package com.aiagent.clinic.controller;

import com.aiagent.clinic.dto.ClinicDtos.*;
import com.aiagent.clinic.entity.AppointmentStatus;
import com.aiagent.clinic.service.AppointmentService;
import com.aiagent.dto.PageResponse;
import com.aiagent.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;

@RestController
@RequestMapping("/api/clinic/appointments")
@RequiredArgsConstructor
public class AppointmentController {

    private final AppointmentService appointmentService;

    /** Staff see all appointments; customers see only their own. */
    @GetMapping
    public PageResponse<AppointmentDto> search(
            @RequestParam(required = false) Long doctorId,
            @RequestParam(required = false) AppointmentStatus status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        var pageable = PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100),
                Sort.by(Sort.Direction.DESC, "appointmentDate", "startTime"));
        return appointmentService.search(CurrentUser.get(), doctorId, status, from, to, pageable);
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ClinicStatsDto stats() {
        return appointmentService.stats();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public AppointmentDto book(@Valid @RequestBody BookAppointmentRequest req) {
        return appointmentService.book(CurrentUser.get(), req);
    }

    @GetMapping("/{code}")
    public AppointmentDto get(@PathVariable String code) {
        return appointmentService.get(CurrentUser.get(), code);
    }

    @PutMapping("/{code}/reschedule")
    public AppointmentDto reschedule(@PathVariable String code, @Valid @RequestBody RescheduleRequest req) {
        return appointmentService.reschedule(CurrentUser.get(), code, req);
    }

    @PostMapping("/{code}/cancel")
    public AppointmentDto cancel(@PathVariable String code) {
        return appointmentService.cancel(CurrentUser.get(), code);
    }

    @PatchMapping("/{code}/status")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public AppointmentDto updateStatus(@PathVariable String code, @Valid @RequestBody StatusUpdateRequest req) {
        return appointmentService.updateStatus(code, req.status());
    }
}
