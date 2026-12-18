import React from "react";
import { Image } from "react-native";

const logoHorizontal = require("../../assets/brand/logo-horizontal.png");
const logoSymbol = require("../../assets/brand/logo-symbol.png");

type Props = {
  compact?: boolean;
  width?: number;
  height?: number;
};

export function BrandLogo({ compact = false, width, height }: Props) {
  if (compact) {
    const w = width ?? 40;
    const h = height ?? 40;
    return (
      <Image
        source={logoSymbol}
        style={{ width: w, height: h }}
        resizeMode="contain"
        accessibilityLabel="Budget Hub Family"
      />
    );
  }

  // Rasio asli logo-horizontal.png ~ 3.05 : 1 (1184 x 388)
  const h = height ?? 52;
  const w = width ?? Math.round(h * 3.05);

  return (
    <Image
      source={logoHorizontal}
      style={{ width: w, height: h }}
      resizeMode="contain"
      accessibilityLabel="Budget Hub Family - Plan. Track. Grow."
    />
  );
}
