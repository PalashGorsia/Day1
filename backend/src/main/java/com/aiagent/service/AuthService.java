package com.aiagent.service;

import com.aiagent.dto.AuthDtos.*;
import com.aiagent.entity.RoleName;
import com.aiagent.entity.User;
import com.aiagent.exception.ConflictException;
import com.aiagent.repository.RoleRepository;
import com.aiagent.repository.UserRepository;
import com.aiagent.security.AppUserPrincipal;
import com.aiagent.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Locale;

@Service
@RequiredArgsConstructor
public class AuthService {

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final PasswordEncoder passwordEncoder;
    private final AuthenticationManager authenticationManager;
    private final JwtService jwtService;

    @Transactional
    public AuthResponse register(RegisterRequest req) {
        String email = req.email().trim().toLowerCase(Locale.ROOT);
        if (userRepository.existsByEmailIgnoreCase(email)) {
            throw new ConflictException("An account with this email already exists");
        }
        User user = new User();
        user.setEmail(email);
        user.setFullName(req.fullName().trim());
        user.setPhone(blankToNull(req.phone()));
        user.setPasswordHash(passwordEncoder.encode(req.password()));
        user.getRoles().add(roleRepository.findByName(RoleName.CUSTOMER)
                .orElseThrow(() -> new IllegalStateException("CUSTOMER role missing")));
        userRepository.save(user);
        return toResponse(user);
    }

    @Transactional(readOnly = true)
    public AuthResponse login(LoginRequest req) {
        var auth = authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(req.email().trim(), req.password()));
        AppUserPrincipal principal = (AppUserPrincipal) auth.getPrincipal();
        User user = userRepository.findById(principal.id()).orElseThrow();
        return toResponse(user);
    }

    private AuthResponse toResponse(User user) {
        String token = jwtService.issue(AppUserPrincipal.from(user));
        return new AuthResponse(token, "Bearer", jwtService.getExpirationSeconds(), UserDto.from(user));
    }

    static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
