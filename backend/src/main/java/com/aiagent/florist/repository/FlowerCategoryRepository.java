package com.aiagent.florist.repository;

import com.aiagent.florist.entity.FlowerCategory;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

public interface FlowerCategoryRepository extends JpaRepository<FlowerCategory, Long> {
    Optional<FlowerCategory> findBySlugIgnoreCase(String slug);

    Optional<FlowerCategory> findByNameIgnoreCase(String name);

    boolean existsByNameIgnoreCase(String name);

    boolean existsBySlug(String slug);

    @Query("select c from FlowerCategory c order by c.name")
    List<FlowerCategory> findAllOrdered();
}
