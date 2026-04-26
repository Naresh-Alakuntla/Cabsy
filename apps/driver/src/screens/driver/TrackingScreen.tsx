import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import MapView, {
  Marker,
  Polyline,
  PROVIDER_GOOGLE,
  Region,
} from 'react-native-maps';
import Geolocation from 'react-native-geolocation-service';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Phone } from 'phosphor-react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Avatar,
  Body,
  Button,
  Caption,
  Heading,
  Micro,
  Price,
} from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import { driverEvents, riderEvents } from '@cabsy/shared';
import { useRideStore } from '@cabsy/shared';
import type { DriverStackParamList } from './types';

type Props = NativeStackScreenProps<DriverStackParamList, 'Tracking'>;

const FALLBACK_REGION: Region = {
  latitude: 12.9716,
  longitude: 77.5946,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

export default function TrackingScreen({
  navigation,
}: Props): React.JSX.Element {
  const ride = useRideStore((s) => s.currentRide);
  const clearRide = useRideStore((s) => s.clearRide);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [driverPos, setDriverPos] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const watchIdRef = useRef<number | null>(null);

  // Keep streaming the driver's location while a ride is in progress so the
  // rider's tracking screen can render us live.
  useEffect(() => {
    watchIdRef.current = Geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setDriverPos({ latitude, longitude });
        void driverEvents.locationUpdate(latitude, longitude).catch(() => {
          // ignore transient ack errors; reconnection retries upstream
        });
      },
      () => {
        // Soft-fail: tracking still works without our live coords.
      },
      {
        enableHighAccuracy: true,
        interval: 4000,
        fastestInterval: 2000,
        distanceFilter: 0,
      },
    );
    return () => {
      if (watchIdRef.current !== null) {
        Geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const onStart = useCallback(async () => {
    if (!ride) return;
    setError(null);
    setSubmitting(true);
    try {
      await driverEvents.startRide(ride.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't start the ride. Try again?";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [ride]);

  const onComplete = useCallback(async () => {
    if (!ride) return;
    setError(null);
    setSubmitting(true);
    try {
      // Helper happens to live on `riderEvents` but emits `ride:completeByDriver`.
      await riderEvents.completeRide(ride.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't end the ride. Try again?";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [ride]);

  const onCollectAndRate = useCallback(() => {
    navigation.replace('Rate');
  }, [navigation]);

  const onCancel = useCallback(async () => {
    if (!ride) return;
    setError(null);
    setSubmitting(true);
    try {
      await riderEvents.cancelRide(ride.id);
      clearRide();
      navigation.popToTop();
    } catch {
      setError("Couldn't cancel. Try again?");
    } finally {
      setSubmitting(false);
    }
  }, [clearRide, navigation, ride]);

  const onCallRider = useCallback(() => {
    // Rider phone is not part of the assigned-ride payload (driver receives the
    // ride DTO, not the rider profile). Open the dialer empty for now.
    void Linking.openURL('tel:').catch(() => undefined);
  }, []);

  if (!ride) {
    return (
      <SafeAreaView style={styles.empty} edges={['top', 'bottom']}>
        <View style={styles.emptyInner}>
          <Heading>No active ride</Heading>
          <Body color="secondary" style={styles.emptyBody}>
            Head back to the home screen.
          </Body>
          <Button
            label="Go home"
            size="lg"
            onPress={() => navigation.popToTop()}
          />
        </View>
      </SafeAreaView>
    );
  }

  const region: Region = driverPos
    ? {
        latitude: driverPos.latitude,
        longitude: driverPos.longitude,
        latitudeDelta: 0.03,
        longitudeDelta: 0.03,
      }
    : {
        latitude: ride.pickupLat,
        longitude: ride.pickupLng,
        latitudeDelta: 0.03,
        longitudeDelta: 0.03,
      };

  const polylineCoords = [
    { latitude: ride.pickupLat, longitude: ride.pickupLng },
    { latitude: ride.dropLat, longitude: ride.dropLng },
  ];

  const fare = ride.finalFare ?? ride.suggestedFare;
  const isAssigned = ride.status === 'assigned';
  const isStarted = ride.status === 'started';
  const isCompleted = ride.status === 'completed';

  return (
    <View style={styles.root}>
      <MapView
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        style={StyleSheet.absoluteFill}
        initialRegion={region ?? FALLBACK_REGION}
        region={region}
        showsUserLocation
        showsMyLocationButton={false}
        toolbarEnabled={false}
      >
        <Marker
          coordinate={{
            latitude: ride.pickupLat,
            longitude: ride.pickupLng,
          }}
          pinColor={colors.accent}
        />
        <Marker
          coordinate={{ latitude: ride.dropLat, longitude: ride.dropLng }}
          pinColor={colors.ink.primary}
        />
        <Polyline
          coordinates={polylineCoords}
          strokeColor={colors.accent}
          strokeWidth={3}
        />
      </MapView>

      <SafeAreaView
        style={styles.overlay}
        pointerEvents="box-none"
        edges={['bottom']}
      >
        <View style={styles.card}>
          <View style={styles.riderRow}>
            <Avatar name="Rider" size={36} />
            <View style={styles.riderIdentity}>
              <Body color="primary">Rider</Body>
              <Caption color="secondary">
                {isCompleted
                  ? 'Cash · trip complete'
                  : isStarted
                    ? 'Cash · trip in progress'
                    : 'Cash · head to pickup'}
              </Caption>
            </View>
            {!isCompleted ? (
              <Pressable
                onPress={onCallRider}
                accessibilityRole="button"
                accessibilityLabel="Call rider"
                hitSlop={8}
                style={styles.phoneBtn}
              >
                <Phone
                  size={18}
                  color={colors.ink.primary}
                  weight="regular"
                />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.addresses}>
            <View style={styles.addrBlock}>
              <Micro color="secondary">Pickup</Micro>
              <Body
                color="primary"
                numberOfLines={2}
                style={styles.addrText}
                accessibilityLabel={`Pickup ${ride.pickupAddress}`}
              >
                {ride.pickupAddress}
              </Body>
            </View>
            <View style={styles.addrBlock}>
              <Micro color="secondary">Drop</Micro>
              <Body
                color="primary"
                numberOfLines={2}
                style={styles.addrText}
                accessibilityLabel={`Drop ${ride.dropAddress}`}
              >
                {ride.dropAddress}
              </Body>
            </View>
          </View>

          <View style={styles.fareRow}>
            <Micro color="secondary">Fare</Micro>
            <Price accessibilityLabel={`Fare rupees ${fare}`}>{`₹${fare}`}</Price>
          </View>

          {error ? (
            <Caption color="danger" style={styles.error}>
              {error}
            </Caption>
          ) : null}

          {isAssigned ? (
            <Button
              label="Start ride"
              size="lg"
              fullWidth
              onPress={onStart}
              loading={submitting}
            />
          ) : null}

          {isStarted ? (
            <Button
              label="End ride"
              size="lg"
              fullWidth
              onPress={onComplete}
              loading={submitting}
            />
          ) : null}

          {isCompleted ? (
            <Button
              label={`Collect ₹${fare} · Rate the rider`}
              accessibilityLabel={`Collect rupees ${fare} and rate the rider`}
              size="lg"
              fullWidth
              onPress={onCollectAndRate}
            />
          ) : null}

          {!isCompleted ? (
            <Pressable
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Cancel ride"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              style={styles.cancel}
              hitSlop={8}
              disabled={submitting}
            >
              <Caption color="danger">Cancel ride</Caption>
            </Pressable>
          ) : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg.primary,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    margin: spacing.lg,
    padding: spacing.lg,
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    gap: spacing.base,
  },
  riderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  riderIdentity: {
    flex: 1,
    marginLeft: spacing.md,
  },
  phoneBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addresses: {
    gap: spacing.sm,
  },
  addrBlock: {
    gap: 2,
  },
  addrText: {
    marginTop: 2,
  },
  fareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  error: {
    marginTop: 0,
  },
  cancel: {
    alignSelf: 'center',
    paddingVertical: spacing.sm,
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    flex: 1,
    backgroundColor: colors.bg.primary,
  },
  emptyInner: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing['3xl'],
    gap: spacing.base,
  },
  emptyBody: {
    marginBottom: spacing.lg,
  },
});
