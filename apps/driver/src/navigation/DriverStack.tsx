import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { colors, typography } from '@cabsy/shared';

import DriverHomeScreen from '../screens/driver/HomeScreen';
import DriverIncomingRideScreen from '../screens/driver/IncomingRideScreen';
import DriverBidScreen from '../screens/driver/BidScreen';
import DriverTrackingScreen from '../screens/driver/TrackingScreen';
import DriverHistoryScreen from '../screens/driver/HistoryScreen';
import DriverRateScreen from '../screens/driver/RateScreen';
import type { DriverStackParamList } from '../screens/driver/types';

const Stack = createNativeStackNavigator<DriverStackParamList>();

export function DriverStack(): React.JSX.Element {
  return (
    <Stack.Navigator
      initialRouteName="Home"
      screenOptions={{
        contentStyle: { backgroundColor: colors.bg.primary },
        headerStyle: { backgroundColor: colors.bg.primary },
        headerTintColor: colors.ink.primary,
        headerTitleStyle: {
          color: colors.ink.primary,
          fontSize: typography.title.fontSize,
          fontWeight: typography.title.fontWeight,
        },
        headerShadowVisible: false,
        headerBackTitle: '',
      }}
    >
      <Stack.Screen
        name="Home"
        component={DriverHomeScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="IncomingRide"
        component={DriverIncomingRideScreen}
        options={{ title: 'New request' }}
      />
      <Stack.Screen
        name="Bid"
        component={DriverBidScreen}
        options={{ title: 'Place a bid' }}
      />
      <Stack.Screen
        name="Tracking"
        component={DriverTrackingScreen}
        options={{ title: 'On the way' }}
      />
      <Stack.Screen
        name="History"
        component={DriverHistoryScreen}
        options={{ title: 'History' }}
      />
      <Stack.Screen
        name="Rate"
        component={DriverRateScreen}
        options={{ title: 'Rate the rider' }}
      />
    </Stack.Navigator>
  );
}
