package com.aiagent.service;

import com.aiagent.dto.AuthDtos.*;
import com.aiagent.dto.PageResponse;
import com.aiagent.entity.Role;
import com.aiagent.entity.RoleName;
import com.aiagent.entity.User;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.repository.RoleRepository;
import com.aiagent.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Pageable;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class UserService {

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final PasswordEncoder passwordEncoder;

    @Transactional(readOnly = true)
    public UserDto get(Long id) {
        return UserDto.from(find(id));
    }

    @Transactional
    public UserDto updateProfile(Long id, UpdateProfileRequest req) {
        User user = find(id);
        user.setFullName(req.fullName().trim());
        user.setPhone(AuthService.blankToNull(req.phone()));
        return UserDto.from(user);
    }

    @Transactional
    public void changePassword(Long id, ChangePasswordRequest req) {
        User user = find(id);
        if (!passwordEncoder.matches(req.currentPassword(), user.getPasswordHash())) {
            throw new BadRequestException("Current password is incorrect");
        }
        user.setPasswordHash(passwordEncoder.encode(req.newPassword()));
    }

    @Transactional(readOnly = true)
    public PageResponse<UserDto> list(String q, Pageable pageable) {
        var page = (q == null || q.isBlank()) ? userRepository.findAll(pageable) : userRepository.search(q.trim(), pageable);
        return PageResponse.of(page, UserDto::from);
    }

    @Transactional
    public UserDto adminUpdate(Long actingAdminId, Long id, AdminUpdateUserRequest req) {
        User user = find(id);
        if (user.getId().equals(actingAdminId) && (!req.enabled() || !req.roles().contains(RoleName.ADMIN))) {
            throw new BadRequestException("You cannot remove your own admin access or disable yourself");
        }
        Set<Role> roles = new HashSet<>();
        for (RoleName rn : req.roles()) {
            roles.add(roleRepository.findByName(rn).orElseThrow(() -> new NotFoundException("Role not found: " + rn)));
        }
        user.setRoles(roles);
        user.setEnabled(req.enabled());
        return UserDto.from(user);
    }

    private User find(Long id) {
        return userRepository.findById(id).orElseThrow(() -> new NotFoundException("User not found"));
    }
}
