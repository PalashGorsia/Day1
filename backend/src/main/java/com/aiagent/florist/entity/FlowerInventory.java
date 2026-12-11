package com.aiagent.florist.entity;

import com.aiagent.entity.BaseEntity;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "flower_inventory")
public class FlowerInventory extends BaseEntity {

    @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "product_id", nullable = false, unique = true)
    private FlowerProduct product;

    @Column(name = "quantity_available", nullable = false)
    private int quantityAvailable;

    @Column(name = "reorder_level", nullable = false)
    private int reorderLevel = 5;

    @Version
    @Column(nullable = false)
    private long version;
}
