package com.earth.config;

import com.earth.security.jwt.JwtAuthenticationFilter;
import com.earth.security.oauth2.EarthOidcUserService;
import com.earth.security.oauth2.OAuth2SuccessHandler;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.List;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private final EarthOidcUserService earthOidcUserService;
    private final OAuth2SuccessHandler oAuth2SuccessHandler;
    private final JwtAuthenticationFilter jwtAuthenticationFilter;
    private final CorsProperties corsProperties;

    public SecurityConfig(EarthOidcUserService earthOidcUserService,
                           OAuth2SuccessHandler oAuth2SuccessHandler,
                           JwtAuthenticationFilter jwtAuthenticationFilter,
                           CorsProperties corsProperties) {
        this.earthOidcUserService = earthOidcUserService;
        this.oAuth2SuccessHandler = oAuth2SuccessHandler;
        this.jwtAuthenticationFilter = jwtAuthenticationFilter;
        this.corsProperties = corsProperties;
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
                .csrf(csrf -> csrf.disable())
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(
                                "/ws/**",
                                "/oauth2/**", "/login/**",
                                "/api/auth/refresh",
                                "/actuator/health",
                                "/swagger-ui/**", "/v3/api-docs/**"
                        ).permitAll()
                        // 플레어 채팅방은 로그인(+레벨) 사용자만 - 조회/전송 모두 인증 필요
                        .requestMatchers("/api/flares/*/chat/**").authenticated()
                        // 라스에 표시되는 플레어 목록/상세는 비로그인 사용자도 볼 수 있어야 한다
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/flares", "/api/flares/*").permitAll()
                        // 비로그인 화면이 자기 접속 국가를 알아야 어느 플레어까지 자세히 볼 수 있는지 안다
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/geo/me").permitAll()
                        // 지명·장소 검색(D-34)과 입력 중 후보·고른 지역의 경계(D-35). 지도를 로그인 없이 보므로 검색도 연다. 접속지별 한도와 서버 전체 호출 간격이 걸려 있다
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/geo/search", "/api/geo/suggest", "/api/geo/place").permitAll()
                        // 홈 라스의 구름 이미지. 누구에게나 같은 위성 영상이다
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/globe/clouds").permitAll()
                        // 지구본의 지진 표시(기상청 통보). 누구에게나 같은 공개 자료다
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/globe/quakes").permitAll()
                        // 브라우저 오류·행동 로그. 오류는 로그인 전에도 나므로 열어 둔다. 한도는 ClientEventController 참고
                        .requestMatchers(org.springframework.http.HttpMethod.POST, com.earth.controller.ClientEventController.PATH).permitAll()
                        // 운영자 검열 API(D-24). 역할은 요청마다 DB의 사용자에서 읽는다(JwtAuthenticationFilter) — 권한을 빼면 바로 막힌다.
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        .requestMatchers("/api/**").authenticated()
                        .anyRequest().permitAll()
                )
                // 인증이 없으면 Spring Security 기본값은 로그인 페이지로 302 리다이렉트하는 것이다.
                // 이 앱은 프론트엔드가 분리된 REST API 서버라 그러면 안 된다 — axios가 리다이렉트를
                // 따라가 구글 로그인 HTML을 받아버리고, 토큰 만료 시 동작해야 할 프론트엔드의
                // 401 인터셉터(리프레시 토큰 재발급)도 영영 트리거되지 않는다. 401로 명확히 응답한다.
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED))
                )
                .oauth2Login(oauth2 -> oauth2
                        .userInfoEndpoint(userInfo -> userInfo.oidcUserService(earthOidcUserService))
                        .successHandler(oAuth2SuccessHandler)
                )
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(corsProperties.allowedOrigins());
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(List.of("*"));
        configuration.setAllowCredentials(true);
        // 프론트가 구름 관측 시각·출처를 읽으려면 노출 헤더로 열어야 한다(기본은 몇 가지 표준 헤더만 보인다).
        configuration.setExposedHeaders(List.of(
                com.earth.controller.GlobeController.OBSERVED_AT_HEADER,
                com.earth.controller.GlobeController.SOURCES_HEADER));

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}
