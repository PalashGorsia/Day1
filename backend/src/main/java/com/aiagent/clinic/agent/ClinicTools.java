package com.aiagent.clinic.agent;

import com.aiagent.ai.tools.*;
import com.aiagent.clinic.dto.ClinicDtos.*;
import com.aiagent.clinic.service.AppointmentService;
import com.aiagent.clinic.service.DoctorService;
import com.aiagent.clinic.service.SlotService;
import com.aiagent.config.AppProperties;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.util.*;

import static com.aiagent.ai.tools.Schema.*;

/** Backend tools exposed to the clinic agent. Every tool reads or writes the real database through services. */
@Component
public class ClinicTools {

    private static final int MAX_SCAN_DAYS = 21;

    private final DoctorService doctorService;
    private final SlotService slotService;
    private final AppointmentService appointmentService;
    private final ToolBinder binder;
    private final AppProperties props;
    private final Clock clock;
    private final List<AgentTool> tools;

    public ClinicTools(DoctorService doctorService, SlotService slotService, AppointmentService appointmentService,
                       ToolBinder binder, AppProperties props, Clock clock) {
        this.doctorService = doctorService;
        this.slotService = slotService;
        this.appointmentService = appointmentService;
        this.binder = binder;
        this.props = props;
        this.clock = clock;
        this.tools = List.of(listSpecializations(), searchDoctors(), getDoctorDetails(), checkAvailableSlots(),
                findNextAvailableSlots(), bookAppointment(), rescheduleAppointment(), cancelAppointment(),
                getAppointmentDetails(), listMyAppointments());
    }

    public List<AgentTool> all() {
        return tools;
    }

    AgentTool listSpecializations() {
        return AgentTool.of("listSpecializations",
                "List the medical specialties offered by doctors currently practising at the clinic.",
                object().build(),
                (args, ctx) -> ToolResult.ok(Map.of("specializations", doctorService.specializations())));
    }

    AgentTool searchDoctors() {
        return AgentTool.of("searchDoctors",
                "Search active doctors by specialization (partial, case-insensitive, e.g. 'cardio'). "
                        + "Omit specialization to list all doctors.",
                object().prop("specialization", string("Specialty to search for, e.g. 'Cardiology'")).build(),
                (args, ctx) -> {
                    List<DoctorDto> doctors = doctorService.search(args.optString("specialization"), null, true);
                    Map<String, Object> data = new LinkedHashMap<>();
                    data.put("count", doctors.size());
                    data.put("doctors", doctors.stream().map(ClinicTools::summary).toList());
                    if (doctors.isEmpty()) {
                        data.put("availableSpecializations", doctorService.specializations());
                        return ToolResult.ok(data);
                    }
                    return ToolResult.ok(data, new UiBlock("doctor_list", Map.of("doctors", doctors)));
                });
    }

    AgentTool getDoctorDetails() {
        return AgentTool.of("getDoctorDetails",
                "Get full details of a doctor: specialization, experience, consultation fee, bio and weekly working hours.",
                object().prop("doctorId", integer("The doctor's numeric id")).required("doctorId").build(),
                (args, ctx) -> {
                    DoctorDto d = doctorService.get(args.longValue("doctorId"));
                    return ToolResult.ok(d, new UiBlock("doctor_list", Map.of("doctors", List.of(d))));
                });
    }

    AgentTool checkAvailableSlots() {
        return AgentTool.of("checkAvailableSlots",
                "Get the free appointment slots of a doctor on a specific date. Only these times may be offered.",
                object().prop("doctorId", integer("The doctor's numeric id"))
                        .prop("date", string("Date in YYYY-MM-DD format"))
                        .required("doctorId", "date").build(),
                (args, ctx) -> {
                    AvailableSlotsDto s = slotService.availableSlots(args.longValue("doctorId"), args.date("date"));
                    DoctorDto d = doctorService.get(s.doctorId());
                    if (s.slots().isEmpty()) {
                        return ToolResult.ok(s);
                    }
                    return ToolResult.ok(s, slotPicker(d, List.of(s)));
                });
    }

    AgentTool findNextAvailableSlots() {
        return AgentTool.of("findNextAvailableSlots",
                "Find the next dates (up to 3) on which a doctor has free slots, starting from a date (default today).",
                object().prop("doctorId", integer("The doctor's numeric id"))
                        .prop("fromDate", string("Optional start date YYYY-MM-DD; defaults to today"))
                        .required("doctorId").build(),
                (args, ctx) -> {
                    long doctorId = args.longValue("doctorId");
                    DoctorDto d = doctorService.get(doctorId);
                    LocalDate today = LocalDate.now(clock);
                    LocalDate from = args.has("fromDate") ? args.date("fromDate") : today;
                    if (from.isBefore(today)) {
                        from = today;
                    }
                    LocalDate last = today.plusDays(props.clinic().bookingWindowDays());
                    List<AvailableSlotsDto> days = new ArrayList<>();
                    for (LocalDate date = from; !date.isAfter(last) && !date.isAfter(from.plusDays(MAX_SCAN_DAYS))
                            && days.size() < 3; date = date.plusDays(1)) {
                        AvailableSlotsDto s = slotService.availableSlots(doctorId, date);
                        if (!s.slots().isEmpty()) {
                            days.add(s);
                        }
                    }
                    Map<String, Object> data = new LinkedHashMap<>();
                    data.put("doctorId", doctorId);
                    data.put("doctorName", d.fullName());
                    data.put("searchedFrom", from);
                    data.put("days", days);
                    if (days.isEmpty()) {
                        data.put("message", "No free slots in the next " + MAX_SCAN_DAYS + " days");
                        return ToolResult.ok(data);
                    }
                    return ToolResult.ok(data, slotPicker(d, days));
                });
    }

    AgentTool bookAppointment() {
        return AgentTool.of("bookAppointment",
                "Book an appointment in a free slot. Only call after the patient explicitly confirmed doctor, date, "
                        + "time and their details. Returns the appointment ID on success.",
                object()
                        .prop("patientDetails", object()
                                .prop("fullName", string("Patient's full name"))
                                .prop("phone", string("Patient's phone number"))
                                .prop("email", string("Patient's email (optional)"))
                                .prop("dateOfBirth", string("Optional date of birth YYYY-MM-DD"))
                                .required("fullName", "phone").build())
                        .prop("doctorId", integer("The doctor's numeric id"))
                        .prop("date", string("Appointment date YYYY-MM-DD"))
                        .prop("time", string("Slot start time HH:mm (24h), exactly as returned by a slot tool"))
                        .prop("reason", string("Optional short reason for the visit"))
                        .required("patientDetails", "doctorId", "date", "time").build(),
                (args, ctx) -> {
                    PatientDetails patient = binder.bind(args.object("patientDetails").raw(), PatientDetails.class);
                    var req = new BookAppointmentRequest(patient, args.longValue("doctorId"), args.date("date"),
                            args.time("time"), args.optString("reason"));
                    binder.validate(req);
                    AppointmentDto a = appointmentService.book(ctx.user(), req);
                    return ToolResult.ok(a, confirmation("booked", a));
                });
    }

    AgentTool rescheduleAppointment() {
        return AgentTool.of("rescheduleAppointment",
                "Move an existing appointment to a new free slot with the same doctor. Confirm with the patient first.",
                object().prop("appointmentId", string("Appointment ID, e.g. APT-7KQ2M9XD"))
                        .prop("newDate", string("New date YYYY-MM-DD"))
                        .prop("newTime", string("New slot start time HH:mm (24h)"))
                        .required("appointmentId", "newDate", "newTime").build(),
                (args, ctx) -> {
                    AppointmentDto a = appointmentService.reschedule(ctx.user(), args.string("appointmentId"),
                            new RescheduleRequest(args.date("newDate"), args.time("newTime")));
                    return ToolResult.ok(a, confirmation("rescheduled", a));
                });
    }

    AgentTool cancelAppointment() {
        return AgentTool.of("cancelAppointment",
                "Cancel an upcoming appointment. Confirm with the patient first.",
                object().prop("appointmentId", string("Appointment ID, e.g. APT-7KQ2M9XD"))
                        .required("appointmentId").build(),
                (args, ctx) -> {
                    AppointmentDto a = appointmentService.cancel(ctx.user(), args.string("appointmentId"));
                    return ToolResult.ok(a, confirmation("cancelled", a));
                });
    }

    AgentTool getAppointmentDetails() {
        return AgentTool.of("getAppointmentDetails",
                "Look up an appointment by its ID (only appointments booked by the current user are visible).",
                object().prop("appointmentId", string("Appointment ID, e.g. APT-7KQ2M9XD"))
                        .required("appointmentId").build(),
                (args, ctx) -> {
                    AppointmentDto a = appointmentService.get(ctx.user(), args.string("appointmentId"));
                    return ToolResult.ok(a, confirmation("details", a));
                });
    }

    AgentTool listMyAppointments() {
        return AgentTool.of("listMyAppointments",
                "List the current user's upcoming (booked or rescheduled) appointments.",
                object().build(),
                (args, ctx) -> {
                    List<AppointmentDto> list = appointmentService.upcomingForUser(ctx.user().id());
                    if (list.isEmpty()) {
                        return ToolResult.ok(Map.of("count", 0, "appointments", List.of()));
                    }
                    return ToolResult.ok(Map.of("count", list.size(), "appointments", list),
                            new UiBlock("appointment_list", Map.of("appointments", list)));
                });
    }

    private static Map<String, Object> summary(DoctorDto d) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", d.id());
        m.put("name", d.fullName());
        m.put("specialization", d.specialization());
        m.put("experienceYears", d.experienceYears());
        m.put("consultationFee", d.consultationFee());
        m.put("workingDays", d.availability().stream()
                .map(a -> a.dayName() + " " + a.startTime() + "-" + a.endTime()).toList());
        return m;
    }

    private static UiBlock slotPicker(DoctorDto d, List<AvailableSlotsDto> days) {
        return new UiBlock("slot_picker", Map.of(
                "doctorId", d.id(), "doctorName", d.fullName(), "specialization", d.specialization(),
                "consultationFee", d.consultationFee(),
                "days", days.stream().map(s -> Map.of("date", s.date(), "dayOfWeek", s.dayOfWeek(),
                        "slots", s.slots())).toList()));
    }

    private static UiBlock confirmation(String action, AppointmentDto a) {
        return new UiBlock("appointment_confirmation", Map.of("action", action, "appointment", a));
    }

}
