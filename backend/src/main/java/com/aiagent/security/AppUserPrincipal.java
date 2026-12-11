package com.aiagent.security;

import com.aiagent.entity.RoleName;
import com.aiagent.entity.User;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

import java.util.Collection;
import java.util.Set;
import java.util.stream.Collectors;

/** Authenticated user. Immutable snapshot taken when the request is authenticated. */
public record AppUserPrincipal(Long id, String email, String fullName, String passwordHash, boolean enabled,
                               Set<RoleName> roles) implements UserDetails {

    public static AppUserPrincipal from(User user) {
        return new AppUserPrincipal(user.getId(), user.getEmail(), user.getFullName(), user.getPasswordHash(),
                user.isEnabled(), user.getRoles().stream().map(r -> r.getName()).collect(Collectors.toUnmodifiableSet()));
    }

    public boolean isStaffOrAdmin() {
        return roles.contains(RoleName.ADMIN) || roles.contains(RoleName.STAFF);
    }

    public boolean isAdmin() {
        return roles.contains(RoleName.ADMIN);
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return roles.stream().map(r -> new SimpleGrantedAuthority("ROLE_" + r.name())).toList();
    }

    @Override
    public String getPassword() {
        return passwordHash;
    }

    @Override
    public String getUsername() {
        return email;
    }

    @Override
    public boolean isEnabled() {
        return enabled;
    }
}
