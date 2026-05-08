// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
"use client";

import { useState, useMemo } from "react";
import { cn } from "@/lib/utils";
import { resolveMediaUrl } from "@/hooks/use-resolved-image-url";

interface LocalImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  fallback?: string;
}

export function LocalImage({ src, fallback, className, alt, ...props }: LocalImageProps) {
  const [error, setError] = useState(false);
  const resolved = useMemo(() => resolveMediaUrl(src), [src]);
  const [currentSrc, setCurrentSrc] = useState(resolved);

  const handleError = () => {
    if (!error && fallback) {
      setError(true);
      setCurrentSrc(resolveMediaUrl(fallback));
    } else {
      setError(true);
    }
  };

  if (resolved !== currentSrc && !error) {
    setCurrentSrc(resolved);
  }

  if (error && !fallback) {
    return (
      <div
        className={cn("flex items-center justify-center bg-muted text-muted-foreground text-xs", className)}
        style={props.style}
      >
        图片加载失败
      </div>
    );
  }

  return <img src={currentSrc} alt={alt} className={className} onError={handleError} {...props} />;
}
