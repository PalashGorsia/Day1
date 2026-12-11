package com.aiagent.florist.service;

import com.aiagent.exception.ConflictException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.florist.dto.FloristDtos.CategoryDto;
import com.aiagent.florist.dto.FloristDtos.CategoryRequest;
import com.aiagent.florist.entity.FlowerCategory;
import com.aiagent.florist.repository.FlowerCategoryRepository;
import com.aiagent.florist.repository.FlowerProductRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class CategoryService {

    private final FlowerCategoryRepository categoryRepository;
    private final FlowerProductRepository productRepository;

    @Transactional(readOnly = true)
    public List<CategoryDto> list() {
        return categoryRepository.findAllOrdered().stream().map(CategoryDto::from).toList();
    }

    /** Resolves a category by id, slug or (case-insensitive) name. */
    @Transactional(readOnly = true)
    public Optional<FlowerCategory> resolve(String idSlugOrName) {
        if (idSlugOrName == null || idSlugOrName.isBlank()) {
            return Optional.empty();
        }
        String v = idSlugOrName.trim();
        if (v.chars().allMatch(Character::isDigit)) {
            return categoryRepository.findById(Long.valueOf(v));
        }
        return categoryRepository.findBySlugIgnoreCase(slugify(v))
                .or(() -> categoryRepository.findByNameIgnoreCase(v));
    }

    @Transactional
    public CategoryDto create(CategoryRequest req) {
        String slug = slugify(req.name());
        if (categoryRepository.existsByNameIgnoreCase(req.name().trim()) || categoryRepository.existsBySlug(slug)) {
            throw new ConflictException("A category with this name already exists");
        }
        FlowerCategory c = new FlowerCategory();
        c.setName(req.name().trim());
        c.setSlug(slug);
        c.setDescription(req.description());
        return CategoryDto.from(categoryRepository.save(c));
    }

    @Transactional
    public CategoryDto update(Long id, CategoryRequest req) {
        FlowerCategory c = find(id);
        String slug = slugify(req.name());
        if (!c.getSlug().equals(slug) && categoryRepository.existsBySlug(slug)) {
            throw new ConflictException("A category with this name already exists");
        }
        c.setName(req.name().trim());
        c.setSlug(slug);
        c.setDescription(req.description());
        return CategoryDto.from(c);
    }

    @Transactional
    public void delete(Long id) {
        FlowerCategory c = find(id);
        if (productRepository.countByCategoryId(id) > 0) {
            throw new ConflictException("Category still contains products. Move or delete them first.");
        }
        categoryRepository.delete(c);
    }

    public FlowerCategory find(Long id) {
        return categoryRepository.findById(id).orElseThrow(() -> new NotFoundException("Category not found: " + id));
    }

    static String slugify(String s) {
        String n = Normalizer.normalize(s.trim(), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
    }
}
