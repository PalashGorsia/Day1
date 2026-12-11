package com.aiagent.config;

import com.aiagent.clinic.entity.Doctor;
import com.aiagent.clinic.entity.DoctorAvailability;
import com.aiagent.clinic.repository.DoctorRepository;
import com.aiagent.entity.Role;
import com.aiagent.entity.RoleName;
import com.aiagent.entity.User;
import com.aiagent.florist.entity.FlowerCategory;
import com.aiagent.florist.entity.FlowerInventory;
import com.aiagent.florist.entity.FlowerProduct;
import com.aiagent.florist.repository.FlowerCategoryRepository;
import com.aiagent.florist.repository.FlowerProductRepository;
import com.aiagent.repository.RoleRepository;
import com.aiagent.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalTime;
import java.util.*;

/**
 * Seeds demo users, doctors and the flower catalogue. Idempotent: each section is only seeded when empty.
 * Disable with SEED_DATA=false.
 */
@Component
@ConditionalOnProperty(prefix = "app.seed", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
public class DataSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final DoctorRepository doctorRepository;
    private final FlowerCategoryRepository categoryRepository;
    private final FlowerProductRepository productRepository;
    private final PasswordEncoder passwordEncoder;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (userRepository.count() == 0) {
            seedUsers();
        }
        if (doctorRepository.count() == 0) {
            seedDoctors();
        }
        if (categoryRepository.count() == 0) {
            seedCatalog();
        }
    }

    private void seedUsers() {
        user("admin@aiagent.local", "Admin@12345", "Alex Admin", "+1 555 0100", RoleName.ADMIN, RoleName.STAFF);
        user("staff@aiagent.local", "Staff@12345", "Sam Staff", "+1 555 0101", RoleName.STAFF);
        user("customer@aiagent.local", "Customer@12345", "Jamie Customer", "+1 555 0102", RoleName.CUSTOMER);
        log.info("Seeded demo users (admin/staff/customer @aiagent.local) — change these passwords in production");
    }

    private void user(String email, String password, String name, String phone, RoleName... roles) {
        User u = new User();
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode(password));
        u.setFullName(name);
        u.setPhone(phone);
        Set<Role> rs = new HashSet<>();
        for (RoleName r : roles) {
            rs.add(roleRepository.findByName(r).orElseThrow());
        }
        u.setRoles(rs);
        userRepository.save(u);
    }

    private void seedDoctors() {
        doctor("Dr. Sarah Chen", "Cardiology", 15, "150.00",
                "Board-certified cardiologist focusing on preventive cardiology and hypertension.",
                "sarah.chen@citycare.example", schedule(new int[]{1, 3, 5}, "09:00", "13:00", 30));
        doctor("Dr. Michael Okafor", "Cardiology", 9, "130.00",
                "Interventional cardiologist with an interest in heart-rhythm disorders.",
                "michael.okafor@citycare.example", schedule(new int[]{2, 4}, "13:00", "17:00", 30));
        doctor("Dr. Priya Raman", "Dermatology", 11, "110.00",
                "Medical and cosmetic dermatology, acne and eczema care.",
                "priya.raman@citycare.example", schedule(new int[]{1, 2, 3, 4}, "10:00", "15:00", 20));
        doctor("Dr. James Whitfield", "Pediatrics", 20, "95.00",
                "Paediatrician caring for newborns through teenagers; vaccinations and growth checks.",
                "james.whitfield@citycare.example", schedule(new int[]{1, 2, 3, 4, 5}, "08:30", "12:30", 20));
        doctor("Dr. Elena Garcia", "General Practice", 8, "70.00",
                "Family physician for routine check-ups, chronic disease management and referrals.",
                "elena.garcia@citycare.example", schedule(new int[]{1, 2, 3, 4, 5, 6}, "09:00", "17:00", 15));
        doctor("Dr. Tomás Novak", "Orthopedics", 13, "140.00",
                "Sports injuries, joint pain and fracture follow-up.",
                "tomas.novak@citycare.example", schedule(new int[]{2, 4}, "09:00", "16:00", 30));
        doctor("Dr. Aisha Bello", "Neurology", 17, "160.00",
                "Headache, epilepsy and sleep-disorder clinic.",
                "aisha.bello@citycare.example", schedule(new int[]{1, 3}, "14:00", "18:00", 40));
        doctor("Dr. Hannah Lee", "Gynecology", 10, "120.00",
                "Women's health, prenatal care and annual exams.",
                "hannah.lee@citycare.example", schedule(new int[]{2, 3, 5}, "09:00", "14:00", 30));
        log.info("Seeded {} doctors", doctorRepository.count());
    }

    private record Window(int day, String start, String end, int slot) {
    }

    private static List<Window> schedule(int[] days, String start, String end, int slot) {
        return Arrays.stream(days).mapToObj(d -> new Window(d, start, end, slot)).toList();
    }

    private void doctor(String name, String spec, int years, String fee, String bio, String email, List<Window> windows) {
        Doctor d = new Doctor();
        d.setFullName(name);
        d.setSpecialization(spec);
        d.setExperienceYears(years);
        d.setConsultationFee(new BigDecimal(fee));
        d.setBio(bio);
        d.setEmail(email);
        for (Window w : windows) {
            DoctorAvailability a = new DoctorAvailability();
            a.setDoctor(d);
            a.setDayOfWeek((short) w.day());
            a.setStartTime(LocalTime.parse(w.start()));
            a.setEndTime(LocalTime.parse(w.end()));
            a.setSlotMinutes(w.slot());
            d.getAvailability().add(a);
        }
        doctorRepository.save(d);
    }

    private void seedCatalog() {
        Map<String, FlowerCategory> c = new HashMap<>();
        c.put("roses", category("Roses", "roses", "Classic roses in every colour."));
        c.put("bouquets", category("Mixed Bouquets", "mixed-bouquets", "Seasonal hand-tied bouquets."));
        c.put("lilies", category("Lilies", "lilies", "Elegant, fragrant lilies."));
        c.put("orchids", category("Orchids", "orchids", "Long-lasting potted orchids."));
        c.put("plants", category("Plants", "plants", "Easy-care indoor plants."));
        c.put("sympathy", category("Sympathy", "sympathy", "Wreaths and arrangements to express condolences."));

        product(c.get("roses"), "Classic Red Rose Bouquet", "A dozen long-stem red roses with eucalyptus, hand-tied.",
                "69.00", "red-roses", true, "12 red roses, eucalyptus, kraft wrap", 25,
                "romance", "anniversary", "valentines", "birthday");
        product(c.get("roses"), "Blush Pink Roses", "Soft pink garden roses for gentle celebrations.",
                "55.00", "pink-roses", true, "10 pink roses, gypsophila", 18,
                "birthday", "mothers-day", "thank-you", "anniversary");
        product(c.get("roses"), "Luxury 24 Rose Box", "Two dozen premium red roses in a keepsake hat box.",
                "149.00", "rose-box", true, "24 premium red roses, round hat box", 6,
                "anniversary", "romance", "valentines", "wedding");
        product(c.get("roses"), "Yellow Friendship Roses", "Bright yellow roses to say thanks or celebrate.",
                "45.00", "yellow-roses", true, "10 yellow roses, ruscus", 20,
                "thank-you", "birthday", "congratulations", "get-well");
        product(c.get("bouquets"), "Sunshine Seasonal Bouquet", "Sunflowers, yellow lilies and chamomile.",
                "49.00", "sunshine", true, "3 sunflowers, 3 lilies, chamomile, greenery", 30,
                "birthday", "get-well", "congratulations", "thank-you", "everyday");
        product(c.get("bouquets"), "Pastel Dream Bouquet", "Peonies, lisianthus and spray roses in pastel tones.",
                "79.00", "pastel", true, "Peonies, lisianthus, spray roses, wax flower", 12,
                "wedding", "new-baby", "mothers-day", "anniversary", "birthday");
        product(c.get("bouquets"), "Bridal Elegance Bouquet", "White roses, calla lilies and orchids for the big day.",
                "129.00", "bridal", true, "White roses, calla lilies, cymbidium orchids, satin ribbon", 8,
                "wedding");
        product(c.get("bouquets"), "Wildflower Meadow Posy", "A cheerful, rustic posy of seasonal wildflowers.",
                "35.00", "wildflower", true, "Seasonal wildflowers, twine wrap", 40,
                "everyday", "thank-you", "birthday", "get-well");
        product(c.get("lilies"), "White Oriental Lilies", "Fragrant white oriental lilies, elegant and calm.",
                "58.00", "white-lilies", true, "6 stems oriental lilies, greenery", 15,
                "sympathy", "wedding", "everyday");
        product(c.get("lilies"), "Pink Stargazer Lilies", "Bold pink stargazers with a beautiful scent.",
                "62.00", "stargazer", true, "6 stems stargazer lilies, salal", 14,
                "birthday", "anniversary", "congratulations");
        product(c.get("orchids"), "White Phalaenopsis Orchid", "Double-stem white orchid in a ceramic pot.",
                "75.00", "orchid-white", false, null, 10,
                "thank-you", "congratulations", "get-well", "everyday");
        product(c.get("orchids"), "Purple Orchid Duo", "Two purple orchids in a modern planter.",
                "95.00", "orchid-purple", false, null, 7,
                "anniversary", "congratulations", "mothers-day");
        product(c.get("plants"), "Peace Lily Plant", "Easy-care air-purifying plant in a woven basket.",
                "39.00", "peace-lily", false, null, 22,
                "get-well", "sympathy", "everyday", "thank-you");
        product(c.get("plants"), "Succulent Garden", "A trio of succulents in a concrete bowl.",
                "29.00", "succulents", false, null, 35,
                "everyday", "thank-you", "birthday");
        product(c.get("sympathy"), "Peaceful White Wreath", "A respectful wreath of white roses, lilies and chrysanthemums.",
                "139.00", "wreath", true, "White roses, lilies, chrysanthemums on a 45cm frame", 5,
                "sympathy");
        product(c.get("sympathy"), "Comfort Sympathy Arrangement", "Soft white and green arrangement in a basket.",
                "69.00", "comfort", true, "White roses, carnations, hydrangea, basket", 9,
                "sympathy", "get-well");
        log.info("Seeded {} flower products", productRepository.count());
    }

    private FlowerCategory category(String name, String slug, String description) {
        FlowerCategory c = new FlowerCategory();
        c.setName(name);
        c.setSlug(slug);
        c.setDescription(description);
        return categoryRepository.save(c);
    }

    private void product(FlowerCategory category, String name, String description, String price, String image,
                         boolean bouquet, String bouquetDetails, int stock, String... occasions) {
        FlowerProduct p = new FlowerProduct();
        p.setCategory(category);
        p.setName(name);
        p.setDescription(description);
        p.setPrice(new BigDecimal(price));
        p.setImageUrl("/images/flowers/" + image + ".svg");
        p.setBouquet(bouquet);
        p.setBouquetDetails(bouquetDetails);
        p.getOccasions().addAll(List.of(occasions));
        FlowerInventory inv = new FlowerInventory();
        inv.setProduct(p);
        inv.setQuantityAvailable(stock);
        inv.setReorderLevel(5);
        p.setInventory(inv);
        productRepository.save(p);
    }
}
