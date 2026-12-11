package com.aiagent.clinic;

import com.aiagent.clinic.dto.ClinicDtos.BookAppointmentRequest;
import com.aiagent.clinic.dto.ClinicDtos.PatientDetails;
import com.aiagent.clinic.service.AppointmentService;
import com.aiagent.entity.RoleName;
import com.aiagent.security.AppUserPrincipal;
import com.aiagent.support.IntegrationTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ClinicIT extends IntegrationTest {

    @Autowired
    AppointmentService appointmentService;

    String staff;
    String customer;
    long doctorId;
    LocalDate monday = LocalDate.now(ZoneOffset.UTC).with(TemporalAdjusters.next(DayOfWeek.MONDAY));

    @BeforeEach
    void setUp() throws Exception {
        staff = registerWithRole("STAFF");
        customer = registerCustomer();
        var res = mvc.perform(post("/api/clinic/doctors").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("fullName", "Dr. Test " + System.nanoTime(),
                                "specialization", "Cardiology", "experienceYears", 10, "consultationFee", 120,
                                "availability", List.of(Map.of("dayOfWeek", 1, "startTime", "09:00",
                                        "endTime", "12:00", "slotMinutes", 30))))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.availability", hasSize(1)));
        doctorId = body(res).get("id").asLong();
    }

    private String bookJson(String time) throws Exception {
        return toJson(Map.of("doctorId", doctorId, "date", monday.toString(), "time", time,
                "patient", Map.of("fullName", "Jane Patient", "phone", "+1 555 0101", "email", "jane@example.com"),
                "reason", "Checkup"));
    }

    @Test
    void customersCannotManageDoctors() throws Exception {
        mvc.perform(post("/api/clinic/doctors").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("fullName", "Dr. X", "specialization", "X", "experienceYears", 1,
                                "consultationFee", 1))))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/clinic/doctors/" + doctorId).header("Authorization", customer))
                .andExpect(status().isForbidden());
    }

    @Test
    void slotsAreGeneratedFromWeeklyAvailability() throws Exception {
        mvc.perform(get("/api/clinic/doctors/" + doctorId + "/slots").param("date", monday.toString())
                        .header("Authorization", customer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.worksThatDay").value(true))
                .andExpect(jsonPath("$.slots", hasSize(6)))
                .andExpect(jsonPath("$.slots[0].start").value("09:00"))
                .andExpect(jsonPath("$.slots[5].end").value("12:00"));
        mvc.perform(get("/api/clinic/doctors/" + doctorId + "/slots").param("date", monday.plusDays(1).toString())
                        .header("Authorization", customer))
                .andExpect(jsonPath("$.worksThatDay").value(false))
                .andExpect(jsonPath("$.slots", hasSize(0)));
        mvc.perform(get("/api/clinic/doctors/" + doctorId + "/slots").param("date", "2020-01-06")
                        .header("Authorization", customer))
                .andExpect(status().isBadRequest());
    }

    @Test
    void fullAppointmentLifecycle() throws Exception {
        var booked = mvc.perform(post("/api/clinic/appointments").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(bookJson("09:30")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.appointmentCode", startsWith("APT-")))
                .andExpect(jsonPath("$.status").value("BOOKED"))
                .andExpect(jsonPath("$.endTime").value("10:00"));
        String code = body(booked).get("appointmentCode").asText();

        // slot is gone, and cannot be double booked by someone else
        mvc.perform(get("/api/clinic/doctors/" + doctorId + "/slots").param("date", monday.toString())
                        .header("Authorization", customer))
                .andExpect(jsonPath("$.slots", hasSize(5)));
        mvc.perform(post("/api/clinic/appointments").header("Authorization", registerCustomer())
                        .contentType(MediaType.APPLICATION_JSON).content(bookJson("09:30")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SLOT_UNAVAILABLE"));

        // another customer cannot see it; staff can
        mvc.perform(get("/api/clinic/appointments/" + code).header("Authorization", registerCustomer()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/clinic/appointments/" + code).header("Authorization", staff))
                .andExpect(status().isOk());
        mvc.perform(get("/api/clinic/appointments/" + code.toLowerCase()).header("Authorization", customer))
                .andExpect(jsonPath("$.patientName").value("Jane Patient"));

        // reschedule frees the old slot
        mvc.perform(put("/api/clinic/appointments/" + code + "/reschedule").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("newDate", monday.toString(), "newTime", "11:00"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RESCHEDULED"))
                .andExpect(jsonPath("$.startTime").value("11:00"));
        mvc.perform(post("/api/clinic/appointments").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(bookJson("09:30")))
                .andExpect(status().isCreated());

        // the customer's list contains both of their appointments only
        mvc.perform(get("/api/clinic/appointments").header("Authorization", customer))
                .andExpect(jsonPath("$.totalElements").value(2));

        // cancel, then cannot cancel again
        mvc.perform(post("/api/clinic/appointments/" + code + "/cancel").header("Authorization", customer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));
        mvc.perform(post("/api/clinic/appointments/" + code + "/cancel").header("Authorization", customer))
                .andExpect(status().isBadRequest());

        // doctor with upcoming bookings cannot be deleted
        mvc.perform(delete("/api/clinic/doctors/" + doctorId).header("Authorization", staff))
                .andExpect(status().isConflict());
    }

    @Test
    void cannotBookInventedSlot() throws Exception {
        mvc.perform(post("/api/clinic/appointments").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(bookJson("09:15")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("Free slots")));
        mvc.perform(post("/api/clinic/appointments").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(bookJson("13:00")))
                .andExpect(status().isConflict());
    }

    @Test
    void overlappingAvailabilityIsRejected() throws Exception {
        mvc.perform(put("/api/clinic/doctors/" + doctorId + "/availability").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(List.of(
                                Map.of("dayOfWeek", 2, "startTime", "09:00", "endTime", "12:00"),
                                Map.of("dayOfWeek", 2, "startTime", "11:00", "endTime", "13:00")))))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/clinic/doctors/" + doctorId + "/availability").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(List.of(
                                Map.of("dayOfWeek", 1, "startTime", "09:00", "endTime", "12:00"),
                                Map.of("dayOfWeek", 3, "startTime", "14:00", "endTime", "16:00", "slotMinutes", 20)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.availability", hasSize(2)));
    }

    @Test
    void unusedDoctorIsHardDeleted() throws Exception {
        mvc.perform(delete("/api/clinic/doctors/" + doctorId).header("Authorization", staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deleted").value(true));
        mvc.perform(get("/api/clinic/doctors/" + doctorId).header("Authorization", staff))
                .andExpect(status().isNotFound());
    }

    @Test
    void concurrentBookingsOfSameSlotOnlyOneSucceeds() throws Exception {
        Long userId = jdbc.queryForObject("select max(id) from users", Long.class);
        var actor = new AppUserPrincipal(userId, "x@example.com", "X", "", true, Set.of(RoleName.CUSTOMER));
        var req = new BookAppointmentRequest(new PatientDetails("Race Patient", "+1 555 0199", null, null),
                doctorId, monday, LocalTime.of(10, 30), null);

        int threads = 8;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger ok = new AtomicInteger();
        AtomicInteger conflicts = new AtomicInteger();
        List<Future<?>> futures = new java.util.ArrayList<>();
        for (int i = 0; i < threads; i++) {
            futures.add(pool.submit(() -> {
                start.await();
                try {
                    appointmentService.book(actor, req);
                    ok.incrementAndGet();
                } catch (com.aiagent.clinic.service.SlotUnavailableException e) {
                    conflicts.incrementAndGet();
                }
                return null;
            }));
        }
        start.countDown();
        for (Future<?> f : futures) {
            f.get(30, TimeUnit.SECONDS);
        }
        pool.shutdown();
        assertThat(ok.get()).isEqualTo(1);
        assertThat(conflicts.get()).isEqualTo(threads - 1);
    }
}
