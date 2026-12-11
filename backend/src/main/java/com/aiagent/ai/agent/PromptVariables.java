package com.aiagent.ai.agent;

import com.aiagent.ai.tools.ToolContext;
import com.aiagent.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Common variables injected into every agent's system prompt (date/time, signed-in user). */
@Component
@RequiredArgsConstructor
public class PromptVariables {

    private final Clock clock;
    private final UserRepository userRepository;

    public Map<String, String> common(ToolContext ctx) {
        LocalDate today = LocalDate.now(clock);
        Map<String, String> v = new HashMap<>();
        v.put("today", today.toString());
        v.put("weekday", today.getDayOfWeek().getDisplayName(TextStyle.FULL, Locale.ENGLISH));
        v.put("now", LocalTime.now(clock).format(DateTimeFormatter.ofPattern("HH:mm")));
        v.put("timezone", clock.getZone().getId());
        v.put("user_name", ctx.user().fullName());
        v.put("user_email", ctx.user().email());
        String phone = userRepository.findById(ctx.user().id()).map(u -> u.getPhone()).orElse(null);
        v.put("user_phone", phone == null ? "" : ", phone: " + phone);
        return v;
    }
}
