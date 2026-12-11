package com.aiagent.dto;

import com.aiagent.entity.RoleName;
import com.aiagent.entity.User;
import jakarta.validation.constraints.*;

import java.time.Instant;
import java.util.Set;
import java.util.stream.Collectors;

public final class AuthDtos {
    private AuthDtos() {
    }

    public static final String PASSWORD_RULE = "^(?=.*[A-Za-z])(?=.*\\d).{8,72}$";
    public static final String PASSWORD_MSG = "Password must be 8-72 characters and contain letters and digits";
    public static final String PHONE_RULE = "^\\+?[0-9 ()\\-]{7,20}$";

    public record RegisterRequest(
            @NotBlank @Email @Size(max = 255) String email,
            @NotBlank @Pattern(regexp = PASSWORD_RULE, message = PASSWORD_MSG) String password,
            @NotBlank @Size(min = 2, max = 120) String fullName,
            @Pattern(regexp = PHONE_RULE, message = "Invalid phone number") String phone) {
    }

    public record LoginRequest(@NotBlank @Email String email, @NotBlank String password) {
    }

    public record AuthResponse(String token, String tokenType, long expiresIn, UserDto user) {
    }

    public record UserDto(Long id, String email, String fullName, String phone, Set<RoleName> roles,
                          boolean enabled, Instant createdAt) {
        public static UserDto from(User u) {
            return new UserDto(u.getId(), u.getEmail(), u.getFullName(), u.getPhone(),
                    u.getRoles().stream().map(r -> r.getName()).collect(Collectors.toSet()), u.isEnabled(),
                    u.getCreatedAt());
        }
    }

    public record UpdateProfileRequest(
            @NotBlank @Size(min = 2, max = 120) String fullName,
            @Pattern(regexp = PHONE_RULE, message = "Invalid phone number") String phone) {
    }

    public record ChangePasswordRequest(
            @NotBlank String currentPassword,
            @NotBlank @Pattern(regexp = PASSWORD_RULE, message = PASSWORD_MSG) String newPassword) {
    }

    public record AdminUpdateUserRequest(@NotEmpty Set<RoleName> roles, @NotNull Boolean enabled) {
    }
}
