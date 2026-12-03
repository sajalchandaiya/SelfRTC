import { SvgXml } from 'react-native-svg';
import { icon, type IconName } from '@selfrtc/client';

/** The SDK's call-UI icons (same set as the web SDK). */
export function Icon({ name, size = 26, color = '#fff' }: { name: IconName; size?: number; color?: string }) {
  return <SvgXml xml={icon(name).replace('currentColor', color)} width={size} height={size} />;
}
