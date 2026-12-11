package com.aiagent.clinic.repository;

import com.aiagent.clinic.entity.Appointment;
import com.aiagent.clinic.entity.AppointmentStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;

public interface AppointmentRepository extends JpaRepository<Appointment, Long> {

    @EntityGraph(attributePaths = {"doctor", "patient"})
    Optional<Appointment> findByAppointmentCodeIgnoreCase(String code);

    boolean existsByAppointmentCode(String code);

    @Query("""
            select a.startTime from Appointment a
            where a.doctor.id = :doctorId and a.appointmentDate = :date and a.status <> com.aiagent.clinic.entity.AppointmentStatus.CANCELLED
            """)
    List<LocalTime> findBookedStartTimes(Long doctorId, LocalDate date);

    boolean existsByDoctorId(Long doctorId);

    @Query("""
            select count(a) from Appointment a where a.doctor.id = :doctorId and a.appointmentDate >= :from
              and a.status in (com.aiagent.clinic.entity.AppointmentStatus.BOOKED, com.aiagent.clinic.entity.AppointmentStatus.RESCHEDULED)
            """)
    long countUpcomingActive(Long doctorId, LocalDate from);

    @EntityGraph(attributePaths = {"doctor", "patient"})
    @Query("""
            select a from Appointment a
            where (:userId is null or a.bookedBy.id = :userId)
              and (:doctorId is null or a.doctor.id = :doctorId)
              and (:status is null or a.status = :status)
              and (cast(:fromDate as date) is null or a.appointmentDate >= :fromDate)
              and (cast(:toDate as date) is null or a.appointmentDate <= :toDate)
            """)
    Page<Appointment> search(Long userId, Long doctorId, AppointmentStatus status, LocalDate fromDate,
                             LocalDate toDate, Pageable pageable);

    @EntityGraph(attributePaths = {"doctor", "patient"})
    @Query("""
            select a from Appointment a where a.bookedBy.id = :userId
              and a.status in (com.aiagent.clinic.entity.AppointmentStatus.BOOKED, com.aiagent.clinic.entity.AppointmentStatus.RESCHEDULED)
              and a.appointmentDate >= :from
            order by a.appointmentDate, a.startTime
            """)
    List<Appointment> findUpcomingForUser(Long userId, LocalDate from);

    long countByStatusIn(List<AppointmentStatus> statuses);

    long countByAppointmentDateAndStatusIn(LocalDate date, List<AppointmentStatus> statuses);
}
