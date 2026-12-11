package com.aiagent.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;
import java.time.ZoneId;

@Configuration
public class TimeConfig {

    /** Business clock: "today" and slot times are evaluated in the configured clinic/shop timezone. */
    @Bean
    public Clock clock(AppProperties props) {
        return Clock.system(ZoneId.of(props.ai().timezone()));
    }
}
