/**
 * Icons: lucide-react only (DESIGN.md). Re-exported under the names the app imports,
 * with the stroke weight fixed here so every screen matches.
 */
import type { CSSProperties } from "react";
import * as Lu from "lucide-react";

type IconProps = {
  size?: number | string;
  className?: string;
  fill?: string;
  style?: CSSProperties;
  "aria-hidden"?: boolean;
};

function make(name: string, Lucide: Lu.LucideIcon) {
  function Icon({ size = 24, ...rest }: IconProps) {
    return <Lucide size={size} strokeWidth={2} aria-hidden {...rest} />;
  }
  Icon.displayName = name;
  return Icon;
}

export const Music2 = make("Music2", Lu.Music2);
export const Search = make("Search", Lu.Search);
export const Library = make("Library", Lu.Library);
export const ListMusic = make("ListMusic", Lu.ListMusic);
export const Settings = make("Settings", Lu.Settings);
export const Plus = make("Plus", Lu.Plus);
export const RefreshCw = make("RefreshCw", Lu.RefreshCw);
export const ArrowDownToLine = make("ArrowDownToLine", Lu.ArrowDownToLine);
export const Play = make("Play", Lu.Play);
export const Pause = make("Pause", Lu.Pause);
export const SkipBack = make("SkipBack", Lu.SkipBack);
export const SkipForward = make("SkipForward", Lu.SkipForward);
export const Shuffle = make("Shuffle", Lu.Shuffle);
export const Repeat = make("Repeat", Lu.Repeat);
export const Repeat1 = make("Repeat1", Lu.Repeat1);
export const X = make("X", Lu.X);
export const Check = make("Check", Lu.Check);
export const Trash2 = make("Trash2", Lu.Trash2);
export const ChevronUp = make("ChevronUp", Lu.ChevronUp);
export const ChevronDown = make("ChevronDown", Lu.ChevronDown);
export const Headphones = make("Headphones", Lu.Headphones);
export const WifiOff = make("WifiOff", Lu.WifiOff);
export const HardDrive = make("HardDrive", Lu.HardDrive);
export const LogOut = make("LogOut", Lu.LogOut);
export const Link = make("Link", Lu.Link);
export const LoaderCircle = make("LoaderCircle", Lu.LoaderCircle);
export const MoreHorizontal = make("MoreHorizontal", Lu.MoreHorizontal);
export const RotateCcw = make("RotateCcw", Lu.RotateCcw);
export const RotateCw = make("RotateCw", Lu.RotateCw);
export const GripVertical = make("GripVertical", Lu.GripVertical);
