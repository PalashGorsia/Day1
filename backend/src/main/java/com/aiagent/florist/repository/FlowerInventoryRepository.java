package com.aiagent.florist.repository;

import com.aiagent.florist.entity.FlowerInventory;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;

public interface FlowerInventoryRepository extends JpaRepository<FlowerInventory, Long> {

    /** Row-locks inventory for the given products, in a stable order to avoid deadlocks. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from FlowerInventory i where i.product.id in :productIds order by i.product.id")
    List<FlowerInventory> lockByProductIds(Collection<Long> productIds);
}
