package com.aiagent.florist.service;

import java.util.Locale;
import java.util.Map;

/** Normalizes free-text occasions ("Bday", "Valentine's Day") to canonical tags ("birthday", "valentines"). */
public final class Occasions {
    private Occasions() {
    }

    private static final Map<String, String> SYNONYMS = Map.ofEntries(
            Map.entry("bday", "birthday"), Map.entry("birthday-party", "birthday"),
            Map.entry("valentine", "valentines"), Map.entry("valentines-day", "valentines"),
            Map.entry("valentine-s-day", "valentines"), Map.entry("love", "romance"), Map.entry("romantic", "romance"),
            Map.entry("get-well-soon", "get-well"), Map.entry("recovery", "get-well"), Map.entry("hospital", "get-well"),
            Map.entry("funeral", "sympathy"), Map.entry("condolence", "sympathy"), Map.entry("condolences", "sympathy"),
            Map.entry("memorial", "sympathy"), Map.entry("thanks", "thank-you"), Map.entry("thankyou", "thank-you"),
            Map.entry("congrats", "congratulations"), Map.entry("graduation", "congratulations"),
            Map.entry("promotion", "congratulations"), Map.entry("new-baby", "new-baby"), Map.entry("baby", "new-baby"),
            Map.entry("mothers-day", "mothers-day"), Map.entry("mother-s-day", "mothers-day"),
            Map.entry("engagement", "wedding"), Map.entry("bridal", "wedding"), Map.entry("marriage", "wedding"),
            Map.entry("just-because", "everyday"), Map.entry("any", "everyday"), Map.entry("home", "everyday"));

    public static String normalize(String occasion) {
        if (occasion == null || occasion.isBlank()) {
            return null;
        }
        String key = occasion.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        return SYNONYMS.getOrDefault(key, key);
    }
}
