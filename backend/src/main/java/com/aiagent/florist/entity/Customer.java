package com.aiagent.florist.entity;

import com.aiagent.entity.BaseEntity;
import com.aiagent.entity.User;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "customers")
public class Customer extends BaseEntity {

    @OneToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id", unique = true)
    private User user;

    @Column(name = "full_name", nullable = false, length = 120)
    private String fullName;

    private String email;

    @Column(nullable = false, length = 30)
    private String phone;
}
