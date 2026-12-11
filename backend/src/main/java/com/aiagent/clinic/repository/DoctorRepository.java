package com.aiagent.clinic.repository;

import com.aiagent.clinic.entity.Doctor;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface DoctorRepository extends JpaRepository<Doctor, Long> {

    @Query("""
            select d from Doctor d
            where (:activeOnly = false or d.active = true)
              and (:specialization is null or lower(d.specialization) like lower(concat('%', cast(:specialization as string), '%')))
              and (:q is null or lower(d.fullName) like lower(concat('%', cast(:q as string), '%')))
            order by d.fullName
            """)
    List<Doctor> search(String specialization, String q, boolean activeOnly);

    @Query("select distinct d.specialization from Doctor d where d.active = true order by d.specialization")
    List<String> findActiveSpecializations();

    boolean existsByEmailIgnoreCase(String email);
}
