package com.aiagent.clinic.repository;

import com.aiagent.clinic.entity.Patient;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface PatientRepository extends JpaRepository<Patient, Long> {
    Optional<Patient> findFirstByUserIdAndPhoneAndFullNameIgnoreCase(Long userId, String phone, String fullName);
}
