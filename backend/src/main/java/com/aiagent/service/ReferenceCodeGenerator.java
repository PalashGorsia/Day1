package com.aiagent.service;

import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.function.Predicate;

/** Generates human-friendly unique references such as APT-7KQ2M9XD (no ambiguous 0/O/1/I characters). */
@Component
public class ReferenceCodeGenerator {

    private static final char[] ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ".toCharArray();
    private final SecureRandom random = new SecureRandom();

    public String generate(String prefix, Predicate<String> exists) {
        for (int attempt = 0; attempt < 10; attempt++) {
            StringBuilder sb = new StringBuilder(prefix).append('-');
            for (int i = 0; i < 8; i++) {
                sb.append(ALPHABET[random.nextInt(ALPHABET.length)]);
            }
            String code = sb.toString();
            if (!exists.test(code)) {
                return code;
            }
        }
        throw new IllegalStateException("Could not generate a unique reference code");
    }
}
