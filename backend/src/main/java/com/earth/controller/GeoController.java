package com.earth.controller;

import com.earth.dto.PlaceResponse;
import com.earth.place.PlaceSearchService;
import com.earth.place.PlaceSuggestService;
import com.earth.security.geo.ViewerCountryResolver;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/geo")
public class GeoController {

    /** 서버가 판정한 접속 국가. 판정하지 못하면 null. */
    public record ViewerCountryResponse(String countryCode) {
    }

    /** 실제 접속자 IP. ClientEventController와 같은 전제(Cloudflare가 엣지에서 덮어쓰므로 터널 뒤에서는 위조할 수 없다). */
    private static final String CLIENT_IP_HEADER = "CF-Connecting-IP";

    private final ViewerCountryResolver viewerCountryResolver;
    private final PlaceSearchService placeSearchService;
    private final PlaceSuggestService placeSuggestService;

    public GeoController(ViewerCountryResolver viewerCountryResolver, PlaceSearchService placeSearchService,
                         PlaceSuggestService placeSuggestService) {
        this.viewerCountryResolver = viewerCountryResolver;
        this.placeSearchService = placeSearchService;
        this.placeSuggestService = placeSuggestService;
    }

    /**
     * 지명·장소 검색(D-34). 지도는 로그인 없이도 보므로 검색도 열어 둔다. 한도는 접속지별로 건다(PlaceSearchService).
     */
    @GetMapping("/search")
    public List<PlaceResponse> search(@RequestParam("q") String query, HttpServletRequest request) {
        return placeSearchService.search(query, clientIp(request));
    }

    /** 입력 중 지역·역 후보(D-35). 경계 없이 가볍게 준다. */
    @GetMapping("/suggest")
    public List<PlaceResponse> suggest(@RequestParam("q") String query, HttpServletRequest request) {
        return placeSuggestService.suggest(query, clientIp(request));
    }

    /** 후보 중 지역을 골랐을 때 그 경계(D-35). ref는 후보의 osmRef. */
    @GetMapping("/place")
    public PlaceResponse place(@RequestParam("ref") String ref, HttpServletRequest request) {
        return placeSearchService.lookup(ref, clientIp(request));
    }

    private static String clientIp(HttpServletRequest request) {
        String ip = request.getHeader(CLIENT_IP_HEADER);
        return ip == null || ip.isBlank() ? request.getRemoteAddr() : ip;
    }

    /**
     * 비로그인 화면이 "어느 나라 플레어까지 자세히 볼 수 있는지"와 구독할 국가 채널을 정하는 데 쓴다.
     * 판정은 서버가 한다. 클라이언트가 국가를 주장하게 두면 그대로 우회된다.
     */
    @GetMapping("/me")
    public ViewerCountryResponse me(HttpServletRequest request) {
        return new ViewerCountryResponse(
                viewerCountryResolver.resolve(request.getHeader(viewerCountryResolver.headerName())).orElse(null));
    }
}
