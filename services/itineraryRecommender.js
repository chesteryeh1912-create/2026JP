function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Calculate straight-line distance in kilometers between two [lat, lng] coordinates.
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Recommend which day in an itinerary best fits a new spot card.
 */
function recommendDayForSpot(spot, days) {
  return days
    .map((day, idx) => {
      let score = 50;
      const reasons = [];

      const sameArea = day.spots.filter((s) => s.area === spot.area);
      if (sameArea.length > 0) {
        score += 35;
        reasons.push(`與同日「${sameArea[0].name}」同屬 ${spot.area} 生活圈`);
      }

      if (spot.lat && spot.lng && day.spots.length > 0) {
        const distances = day.spots
          .filter((s) => s.lat && s.lng)
          .map((s) => haversineKm(spot.lat, spot.lng, s.lat, s.lng));
        if (distances.length > 0) {
          const minKm = Math.min(...distances);
          if (minKm <= 2.5) {
            score += 20;
            reasons.push(`距離當日景點最近僅 ${minKm.toFixed(1)} km`);
          } else if (minKm > 8) {
            score -= 10;
            reasons.push(`距離當日景點較遠（最近 ${minKm.toFixed(1)} km）`);
          }
        }
      }

      const totalHours = day.spots.reduce((sum, s) => sum + Number(s.duration || 1.5), 0);
      if (totalHours + Number(spot.duration || 1.5) <= 6.5) {
        score += 12;
      } else {
        score -= 18;
        reasons.push(`當日已排 ${totalHours} 小時，行程偏滿`);
      }

      const sameSlot = day.spots.filter((s) => s.bestTime === spot.bestTime).length;
      if (sameSlot === 0) score += 8;

      return { dayIndex: idx, dayId: day.id, score, reasons };
    })
    .sort((a, b) => b.score - a.score);
}

module.exports = { haversineKm, recommendDayForSpot };
