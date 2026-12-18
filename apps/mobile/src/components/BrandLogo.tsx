import React from "react";
import LogoHorizontal from "../../assets/brand/logo-horizontal.svg";
import LogoSymbol from "../../assets/brand/logo-symbol.svg";

type Props = {
  compact?: boolean;
  width?: number;
  height?: number;
};

export function BrandLogo({ compact = false, width, height }: Props) {
  if (compact) {
    return <LogoSymbol width={width ?? 36} height={height ?? 36} />;
  }
  return <LogoHorizontal width={width ?? 172} height={height ?? 36} />;
}
