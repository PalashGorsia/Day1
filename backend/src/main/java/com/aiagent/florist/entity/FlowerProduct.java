package com.aiagent.florist.entity;

import com.aiagent.entity.BaseEntity;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.util.LinkedHashSet;
import java.util.Set;

@Getter
@Setter
@Entity
@Table(name = "flower_products")
public class FlowerProduct extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "category_id", nullable = false)
    private FlowerCategory category;

    @Column(nullable = false, unique = true, length = 150)
    private String name;

    @Column(columnDefinition = "text")
    private String description;

    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal price;

    @Column(name = "image_url", length = 500)
    private String imageUrl;

    @Column(name = "is_bouquet", nullable = false)
    private boolean bouquet;

    @Column(name = "bouquet_details", columnDefinition = "text")
    private String bouquetDetails;

    @Column(nullable = false)
    private boolean active = true;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "flower_product_occasions", joinColumns = @JoinColumn(name = "product_id"))
    @Column(name = "occasion", nullable = false, length = 40)
    private Set<String> occasions = new LinkedHashSet<>();

    @OneToOne(mappedBy = "product", cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    private FlowerInventory inventory;

    public int stock() {
        return inventory == null ? 0 : inventory.getQuantityAvailable();
    }
}
