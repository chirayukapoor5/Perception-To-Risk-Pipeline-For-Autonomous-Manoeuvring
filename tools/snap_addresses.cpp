#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <limits>
#include <unordered_map>
#include <vector>

namespace {

struct Segment {
    int road_id;
    int index;
    long double x;
    long double z;
    long double dx;
    long double dz;
    long double length_squared;
};

int invalid_input(const char* item, int row) {
    std::cerr << "Invalid " << item;
    if (row > 0) {
        std::cerr << " at row " << row;
    }
    std::cerr << '\n';
    return 1;
}

}  // namespace

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int segment_count;
    int address_count;
    if (!(std::cin >> segment_count >> address_count) ||
        segment_count < 0 || address_count < 0) {
        return invalid_input("segment and address counts", 0);
    }

    std::unordered_map<int, std::vector<Segment>> streets;
    for (int i = 0; i < segment_count; ++i) {
        int street_id;
        Segment segment{};
        double x1, z1, x2, z2;
        if (!(std::cin >> street_id >> segment.road_id >> segment.index >>
              x1 >> z1 >> x2 >> z2) ||
            !std::isfinite(x1) || !std::isfinite(z1) ||
            !std::isfinite(x2) || !std::isfinite(z2)) {
            return invalid_input("road segment", i + 1);
        }
        segment.x = x1;
        segment.z = z1;
        segment.dx = x2 - segment.x;
        segment.dz = z2 - segment.z;
        segment.length_squared = segment.dx * segment.dx + segment.dz * segment.dz;
        streets[street_id].push_back(segment);
    }

    std::cout << std::setprecision(12);
    for (int i = 0; i < address_count; ++i) {
        int street_id;
        double x, z;
        if (!(std::cin >> street_id >> x >> z) ||
            !std::isfinite(x) || !std::isfinite(z)) {
            return invalid_input("address", i + 1);
        }

        const auto street = streets.find(street_id);
        if (street == streets.end()) {
            std::cout << "-1 -1 0 -1\n";
            continue;
        }

        const Segment* nearest = nullptr;
        long double nearest_t = 0;
        long double nearest_distance_squared = std::numeric_limits<long double>::infinity();
        for (const Segment& segment : street->second) {
            const long double offset_x = x - segment.x;
            const long double offset_z = z - segment.z;
            long double t = 0;
            if (segment.length_squared > 0) {
                t = (offset_x * segment.dx + offset_z * segment.dz) / segment.length_squared;
                t = std::max(0.0L, std::min(t, 1.0L));
            }
            const long double error_x = offset_x - t * segment.dx;
            const long double error_z = offset_z - t * segment.dz;
            const long double distance_squared = error_x * error_x + error_z * error_z;
            if (nearest == nullptr || distance_squared < nearest_distance_squared) {
                nearest = &segment;
                nearest_t = t;
                nearest_distance_squared = distance_squared;
            }
        }
        std::cout << nearest->road_id << ' ' << nearest->index << ' '
                  << nearest_t << ' ' << std::sqrt(nearest_distance_squared) << '\n';
    }

    std::cin >> std::ws;
    if (!std::cin.eof()) {
        return invalid_input("trailing input", 0);
    }
    return std::cout ? 0 : 1;
}
