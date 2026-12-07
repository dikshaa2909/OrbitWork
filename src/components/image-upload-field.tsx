"use client";

import React, { useEffect, useMemo, useRef } from "react";
import Image from "next/image";
import { ImageIcon } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

interface ImageUploadFieldProps {
  value: File | string | null | undefined;
  onChange: (value: File | string | null | undefined) => void;
  label?: string;
  helperText?: string;
  disabled?: boolean;
  fallbackIcon?: React.ReactNode;
  shape?: "square" | "rounded";
}

export const ImageUploadField: React.FC<ImageUploadFieldProps> = ({
  value,
  onChange,
  label = "Icon",
  helperText = "JPG, PNG or WEBP, max 2MB",
  disabled = false,
  fallbackIcon,
  shape = "square",
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const previewUrl = useMemo(() => {
    if (!value) return null;
    if (value instanceof File) {
      return URL.createObjectURL(value);
    }
    return value;
  }, [value]);

  useEffect(() => {
    if (value instanceof File && previewUrl) {
      return () => URL.revokeObjectURL(previewUrl);
    }
  }, [value, previewUrl]);

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onChange(file);
    }
  };

  const radiusClass = shape === "rounded" ? "rounded-xl" : "rounded-md";

  return (
    <div className="flex flex-col gap-y-2">
      <div className="flex items-center gap-x-5">
        {previewUrl ? (
          <div className={`size-[72px] relative ${radiusClass} overflow-hidden border shrink-0`}>
            <Image
              alt={label}
              fill
              className="object-cover"
              src={previewUrl}
            />
          </div>
        ) : (
          <Avatar className={`size-[72px] ${radiusClass}`}>
            <AvatarFallback className={radiusClass}>
              {fallbackIcon || <ImageIcon className="size-[36px] text-neutral-400" />}
            </AvatarFallback>
          </Avatar>
        )}

        <div className="flex flex-col">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{helperText}</p>
          <input
            className="hidden"
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            ref={inputRef}
            onChange={handleImageChange}
            disabled={disabled}
          />
          {previewUrl ? (
            <Button
              type="button"
              disabled={disabled}
              variant="destructive"
              size="xs"
              className="w-fit mt-2"
              onClick={() => {
                onChange("");
                if (inputRef.current) {
                  inputRef.current.value = "";
                }
              }}
            >
              Remove Image
            </Button>
          ) : (
            <Button
              type="button"
              disabled={disabled}
              variant="teritary"
              size="xs"
              className="w-fit mt-2"
              onClick={() => inputRef.current?.click()}
            >
              Upload Image
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
