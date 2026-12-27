export const DEFAULT_VEHICLE_ID = "compact";

export const VEHICLES = {
  compact: {
    id: "compact",
    key: "1",
    name: "Compact",
    label: "Compact Courier",
    tag: "Balanced",
    kind: "ground",
    color: "#ffc521",
    accent: "#ffe05a",
    glow: "#ffda4b",
    routeColor: "#3b9eff",
    stats: {
      speed: 62,
      accel: 68,
      handling: 76,
      energy: 78,
    },
    droneCompat: "Full Sync (+20% air regen)",
    droneRegenBonus: 1.2,
    audio: { baseFreq: 42, wave: "triangle", revMult: 4.4, hornA: 420, hornB: 525 },
    freeRoam: {
      mass: 1.0,
      maxSpeed: 30,          // ~108 km/h
      boostSpeed: 41,        // ~148 km/h
      reverseSpeed: 11,
      accel: 11.5,
      boostAccel: 22,
      brakeDecel: 22,        // balanced crisp brakes
      coastDrag: 2.1,
      steerRate: 2.75,
      steerSpeedFalloff: 0.42,
      lateralGrip: 7.4,      // predictable grip, mild drift on handbrake
      handbrakeGrip: 2.0,
      handbrakeDecel: 13,
      offroadGrip: 0.90,
      bodyRoll: 1.5,
      noseDive: 0.045,
      radius: 2.05,
      wheelRadius: 0.46,
      energyCapacity: 1.0,
      boostDrain: 0.40,
      energyRegen: 0.22,
      driftCharge: 0.08,
      rerouteInterval: 0.35,
      gears: 5,
    },
    classic: {
      cruiseSpeed: 11.6,
      boostSpeed: 17.8,
      accel: 33,
      boostAccel: 54,
      turnEase: 13,
      bankFactor: 1.4,
      pitchFactor: 0.04,
      wheelRadius: 0.46,
      driftGrip: 0.85,
      energyCapacity: 1.0,
      boostDrain: 0.42,
      energyRegen: 0.24,
      rerouteInterval: 0.35,
    },
    helsinki: {
      maxSpeed: 23,
      boostSpeed: 31,
      reverseSpeed: 7,
      accel: 8.0,
      boostAccel: 14.5,
      brake: 21,
      reverseAccel: 5,
      turnBase: 2.65,
      turnSpeedDrop: 1.6,
      curbRetention: 0.35,
      lookAheadBase: 3.0,
      lookAheadSpeed: 0.27,
      bankFactor: 1.5,
      pitchFactor: 0.038,
      driftFactor: 0.22,
      wheelRadius: 0.46,
      energyCapacity: 1.0,
      boostDrain: 0.42,
      energyRegen: 0.22,
      rerouteInterval: 0.35,
    },
  },
  suv: {
    id: "suv",
    key: "2",
    name: "SUV",
    label: "Heavy SUV",
    tag: "140% Tank",
    kind: "ground",
    color: "#36a98f",
    accent: "#6be0c2",
    glow: "#58ecc7",
    routeColor: "#3b9eff",
    stats: {
      speed: 52,
      accel: 50,
      handling: 56,
      energy: 100,
    },
    droneCompat: "Cargo Relay (140% tank)",
    droneRegenBonus: 1.0,
    audio: { baseFreq: 29, wave: "triangle", revMult: 3.5, hornA: 290, hornB: 365 },
    freeRoam: {
      mass: 2.25,            // bulldozes traffic, resists bounce
      maxSpeed: 25.5,        // ~92 km/h
      boostSpeed: 35,        // ~126 km/h
      reverseSpeed: 9.5,
      accel: 8.6,            // heavy launch momentum
      boostAccel: 16.5,
      brakeDecel: 15.0,      // noticeably longer heavy stopping distance!
      coastDrag: 1.55,
      steerRate: 2.15,       // wide steady turning radius
      steerSpeedFalloff: 0.38,
      lateralGrip: 8.4,      // planted & stable off-road
      handbrakeGrip: 3.1,
      handbrakeDecel: 10,
      offroadGrip: 0.98,     // dominates grass, parks, curbs
      bodyRoll: 2.25,        // heavy tall SUV suspension roll
      noseDive: 0.068,       // big dive under braking
      radius: 2.35,
      wheelRadius: 0.54,
      energyCapacity: 1.4,
      boostDrain: 0.28,
      energyRegen: 0.19,
      driftCharge: 0.05,
      rerouteInterval: 0.4,
      gears: 4,
    },
    classic: {
      cruiseSpeed: 10.9,
      boostSpeed: 16.6,
      accel: 25,
      boostAccel: 42,
      turnEase: 9.2,
      bankFactor: 1.85,
      pitchFactor: 0.055,
      wheelRadius: 0.54,
      driftGrip: 0.94,
      energyCapacity: 1.4,
      boostDrain: 0.30,
      energyRegen: 0.20,
      rerouteInterval: 0.4,
    },
    helsinki: {
      maxSpeed: 21.5,
      boostSpeed: 29.5,
      reverseSpeed: 6.5,
      accel: 6.6,
      boostAccel: 12.2,
      brake: 18.5,
      reverseAccel: 4.8,
      turnBase: 2.15,
      turnSpeedDrop: 1.25,
      curbRetention: 0.78,
      lookAheadBase: 3.5,
      lookAheadSpeed: 0.3,
      bankFactor: 1.9,
      pitchFactor: 0.05,
      driftFactor: 0.14,
      wheelRadius: 0.54,
      energyCapacity: 1.4,
      boostDrain: 0.30,
      energyRegen: 0.18,
      rerouteInterval: 0.4,
    },
  },
  sports: {
    id: "sports",
    key: "3",
    name: "Sports",
    label: "Apex Drift",
    tag: "Fast Drift",
    kind: "ground",
    color: "#ff385c",
    accent: "#ff8599",
    glow: "#ff5c7c",
    routeColor: "#3b9eff",
    stats: {
      speed: 98,
      accel: 94,
      handling: 92,
      energy: 72,
    },
    droneCompat: "Aero Link (drift charges)",
    droneRegenBonus: 1.05,
    audio: { baseFreq: 58, wave: "sawtooth", revMult: 6.1, hornA: 510, hornB: 640 },
    freeRoam: {
      mass: 0.85,
      maxSpeed: 46,          // ~166 km/h!
      boostSpeed: 60,        // ~216 km/h!
      reverseSpeed: 13.5,
      accel: 18.5,           // explosive supercar thrust
      boostAccel: 34,
      brakeDecel: 34,        // razor-sharp carbon-ceramic brakes
      coastDrag: 2.3,
      steerRate: 3.35,       // aggressive turn-in
      steerSpeedFalloff: 0.36,
      lateralGrip: 4.6,      // lively tail-happy drift feel!
      handbrakeGrip: 1.15,   // long dramatic GTA drift slides
      handbrakeDecel: 9.5,
      offroadGrip: 0.72,     // looser on grass/parks
      bodyRoll: 1.15,        // stiff race coilovers
      noseDive: 0.036,
      radius: 2.1,
      wheelRadius: 0.44,
      energyCapacity: 0.88,
      boostDrain: 0.45,
      energyRegen: 0.25,
      driftCharge: 0.30,     // drifting refills nitro fast!
      rerouteInterval: 0.25,
      gears: 7,
    },
    classic: {
      cruiseSpeed: 14.4,
      boostSpeed: 21.2,
      accel: 46,
      boostAccel: 72,
      turnEase: 16.5,
      bankFactor: 2.1,
      pitchFactor: 0.05,
      wheelRadius: 0.44,
      driftGrip: 0.55,
      energyCapacity: 0.85,
      boostDrain: 0.48,
      energyRegen: 0.28,
      rerouteInterval: 0.25,
    },
    helsinki: {
      maxSpeed: 29.5,
      boostSpeed: 39,
      reverseSpeed: 8.5,
      accel: 11.4,
      boostAccel: 20,
      brake: 25,
      reverseAccel: 6.2,
      turnBase: 3.25,
      turnSpeedDrop: 1.65,
      curbRetention: 0.48,
      lookAheadBase: 3.2,
      lookAheadSpeed: 0.31,
      bankFactor: 2.2,
      pitchFactor: 0.048,
      driftFactor: 0.65,
      wheelRadius: 0.44,
      energyCapacity: 0.85,
      boostDrain: 0.46,
      energyRegen: 0.25,
      rerouteInterval: 0.25,
    },
  },
  drone: {
    id: "drone",
    key: "4",
    name: "Drone",
    label: "SkyCourier Drone",
    tag: "12.5 Hz Air",
    kind: "air",
    color: "#33e3ff",
    accent: "#a5fbff",
    glow: "#3ef3ff",
    routeColor: "#3ef3ff",
    stats: {
      speed: 100,
      accel: 100,
      handling: 100,
      energy: 88,
    },
    droneCompat: "Direct Vector Flight",
    droneRegenBonus: 1.0,
    audio: { baseFreq: 108, wave: "sine", revMult: 6.6, hornA: 680, hornB: 880 },
    freeRoam: {
      mass: 0.6,
      maxSpeed: 36,          // ~130 km/h
      boostSpeed: 52,        // ~187 km/h
      reverseSpeed: 22,
      accel: 22,
      boostAccel: 38,
      brakeDecel: 34,
      coastDrag: 4.5,
      steerRate: 4.2,
      steerSpeedFalloff: 0.15,
      lateralGrip: 6.2,
      handbrakeGrip: 6.2,
      handbrakeDecel: 26,
      offroadGrip: 1.0,
      bodyRoll: 3.0,
      noseDive: 0.25,
      radius: 1.65,
      wheelRadius: 0.46,
      energyCapacity: 1.15,
      boostDrain: 0.34,
      energyRegen: 0.28,
      driftCharge: 0,
      rerouteInterval: 0.08,
      cruiseAltitude: 18,
      gears: 1,
    },
    classic: {
      cruiseSpeed: 16.2,
      boostSpeed: 24.5,
      accel: 54,
      boostAccel: 86,
      turnEase: 22,
      bankFactor: 3.2,
      pitchFactor: 0.28,
      wheelRadius: 0.46,
      driftGrip: 0.3,
      energyCapacity: 1.15,
      boostDrain: 0.38,
      energyRegen: 0.30,
      rerouteInterval: 0.08,
      cruiseAltitude: 9.5,
    },
    helsinki: {
      maxSpeed: 28.5,
      boostSpeed: 40,
      reverseSpeed: 16,
      accel: 15.5,
      boostAccel: 26,
      brake: 30,
      reverseAccel: 14,
      turnBase: 4.8,
      turnSpeedDrop: 0.9,
      curbRetention: 1.0,
      lookAheadBase: 6.5,
      lookAheadSpeed: 0.24,
      bankFactor: 3.0,
      pitchFactor: 0.26,
      driftFactor: 0.3,
      wheelRadius: 0.46,
      energyCapacity: 1.15,
      boostDrain: 0.36,
      energyRegen: 0.28,
      rerouteInterval: 0.08,
      cruiseAltitude: 19.5,
    },
  },
};

export const VEHICLE_LIST = [
  VEHICLES.compact,
  VEHICLES.suv,
  VEHICLES.sports,
  VEHICLES.drone,
];

export const GROUND_VEHICLE_IDS = ["compact", "suv", "sports"];

export function getVehicle(id) {
  return Object.hasOwn(VEHICLES, id) ? VEHICLES[id] : VEHICLES[DEFAULT_VEHICLE_ID];
}

export function isDroneVehicle(id) {
  return getVehicle(id).kind === "air";
}

export function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(whole / 60);
  const secs = String(whole % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

export function formatArrivalClock(etaSeconds) {
  const arrival = new Date(Date.now() + Math.max(0, etaSeconds || 0) * 1000);
  return arrival.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}
