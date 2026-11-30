"""Transport-cost assumptions for the best-mandi suggestion (PRD F6). Clearly an estimate.

Distance is the straight line between the district headquarters and the mandi times a road
factor. Cost is a flat ₹ per quintal per km of truck freight; the default ₹0.40 ≈ ₹4 per
tonne-km. Callers may pass their own rate within [0, MAX_COST_PER_QUINTAL_KM].
"""

import math
from dataclasses import dataclass

DEFAULT_COST_PER_QUINTAL_KM = 0.40
MAX_COST_PER_QUINTAL_KM = 5.0
ROAD_FACTOR = 1.3
MAX_DISTANCE_KM = 400.0
NOTE = (
    "Transport cost is a rough estimate: straight-line distance from the district headquarters "
    "x 1.3 for roads, times a flat rate per quintal per km. Real freight, loading, commission "
    "and spoilage costs vary."
)


@dataclass(frozen=True)
class District:
    slug: str
    name: str
    state: str
    lat: float  # district headquarters
    lon: float


# Districts that grow or trade the v1 commodities (where v1 mandis are).
DISTRICTS = {
    d.slug: d
    for d in (
        District("nashik", "Nashik", "Maharashtra", 19.997, 73.790),
        District("mandsaur", "Mandsaur", "Madhya Pradesh", 24.076, 75.069),
        District("bengaluru", "Bengaluru Urban", "Karnataka", 12.972, 77.594),
        District("kolar", "Kolar", "Karnataka", 13.137, 78.129),
        District("chikkaballapur", "Chikkaballapur", "Karnataka", 13.435, 77.727),
        District("annamayya", "Annamayya", "Andhra Pradesh", 14.051, 78.751),
        District("chittoor", "Chittoor", "Andhra Pradesh", 13.217, 79.100),
        District("delhi", "Delhi", "Delhi", 28.651, 77.231),
        District("agra", "Agra", "Uttar Pradesh", 27.177, 78.008),
        District("kolkata", "Kolkata", "West Bengal", 22.573, 88.364),
        District("hooghly", "Hooghly", "West Bengal", 22.900, 88.390),
    )
}


def road_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Haversine distance x ROAD_FACTOR, in km."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a)) * ROAD_FACTOR
