import type { LinkingOptions } from '@react-navigation/native';

import type { AuthStackParamList } from '@cabsy/shared';
import type { DriverStackParamList } from '../screens/driver/types';

// Root is a tagged union: at runtime the active stack is decided by the
// auth + onboarding gate in RootNavigator.
export type RootStackParamList = AuthStackParamList | DriverStackParamList;

export type { AuthStackParamList, DriverStackParamList };

// TODO: deep linking — flesh out screens map once routes stabilize.
export const linking: LinkingOptions<Record<string, object | undefined>> = {
  prefixes: ['cabsy-driver://'],
  config: {
    screens: {},
  },
};
