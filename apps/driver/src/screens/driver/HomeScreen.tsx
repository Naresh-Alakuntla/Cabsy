import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import MapView, { PROVIDER_GOOGLE, Region } from 'react-native-maps';
import Geolocation from 'react-native-geolocation-service';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CaretDown, CaretUp } from 'phosphor-react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import {
  Button,
  Caption,
  Micro,
  Pill,
  Price,
  Title,
} from '@cabsy/shared';
import { colors } from '@cabsy/shared';
import { radius } from '@cabsy/shared';
import { spacing } from '@cabsy/shared';
import { driverEvents, useSocketEvent } from '@cabsy/shared';
import { ServerEvents } from '@cabsy/shared';
import type { RideNewRequestPayload } from '@cabsy/shared';
import { getEarnings, type EarningsDto } from '@cabsy/shared';
import type { DriverStackParamList } from './types';

const EARNINGS_REFRESH_MS = 60_000;

type Props = NativeStackScreenProps<DriverStackParamList, 'Home'>;

type LocationStatus = 'idle' | 'requesting' | 'granted' | 'denied' | 'error';

const FALLBACK_REGION: Region = {
  // Bengaluru fallback when permission denied or geolocation fails.
  latitude: 12.9716,
  longitude: 77.5946,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

async function ensureLocationPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    const result = await Geolocation.requestAuthorization('whenInUse');
    return result === 'granted';
  }
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export default function HomeScreen({ navigation }: Props): React.JSX.Element {
  const [region, setRegion] = useState<Region | null>(null);
  const [locStatus, setLocStatus] = useState<LocationStatus>('idle');
  const [isOnline, setIsOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [earningsExpanded, setEarningsExpanded] = useState(true);
  const [earnings, setEarnings] = useState<EarningsDto | null>(null);

  const watchIdRef = useRef<number | null>(null);

  const refreshEarnings = useCallback(async () => {
    try {
      const res = await getEarnings();
      setEarnings(res.earnings);
    } catch {
      // Earnings is best-effort — keep the last good value rather than blanking
      // out the card on transient network blips.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshEarnings();
      const id = setInterval(() => {
        void refreshEarnings();
      }, EARNINGS_REFRESH_MS);
      return () => clearInterval(id);
    }, [refreshEarnings]),
  );

  // Initial position bootstrap so the map centers on the driver.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLocStatus('requesting');
      const granted = await ensureLocationPermission();
      if (cancelled) return;
      if (!granted) {
        setLocStatus('denied');
        return;
      }
      Geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          setRegion({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            latitudeDelta: 0.02,
            longitudeDelta: 0.02,
          });
          setLocStatus('granted');
        },
        () => {
          if (cancelled) return;
          setLocStatus('error');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
      );
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stopWatcher = useCallback(() => {
    if (watchIdRef.current !== null) {
      Geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const startWatcher = useCallback(() => {
    if (watchIdRef.current !== null) {
      return;
    }
    watchIdRef.current = Geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setRegion((prev) =>
          prev
            ? { ...prev, latitude, longitude }
            : {
                latitude,
                longitude,
                latitudeDelta: 0.02,
                longitudeDelta: 0.02,
              },
        );
        // Server rate-limits to 1/sec, so we don't need to throttle on-device.
        void driverEvents.locationUpdate(latitude, longitude).catch(() => {
          // Swallow heartbeat ack errors; transport reconnection handles it.
        });
      },
      () => {
        setLocStatus('error');
      },
      {
        enableHighAccuracy: true,
        interval: 4000,
        fastestInterval: 2000,
        distanceFilter: 0,
      },
    );
  }, []);

  // Make sure we stop the watcher if the screen unmounts mid-online.
  useEffect(() => stopWatcher, [stopWatcher]);

  const goOnline = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const granted = await ensureLocationPermission();
      if (!granted) {
        setLocStatus('denied');
        setError('Enable location to go online.');
        return;
      }
      await driverEvents.goOnline();
      setIsOnline(true);
      startWatcher();
    } catch {
      setError("Couldn't go online. Try again?");
    } finally {
      setBusy(false);
    }
  }, [startWatcher]);

  const goOffline = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await driverEvents.goOffline();
      setIsOnline(false);
      stopWatcher();
    } catch {
      setError("Couldn't go offline. Try again?");
    } finally {
      setBusy(false);
    }
  }, [stopWatcher]);

  const onToggleStatus = useCallback(() => {
    if (busy) return;
    if (isOnline) {
      void goOffline();
    } else {
      void goOnline();
    }
  }, [busy, goOffline, goOnline, isOnline]);

  useSocketEvent<RideNewRequestPayload>(
    ServerEvents.RideNewRequest,
    (payload) => {
      navigation.push('IncomingRide', { request: payload });
    },
    [navigation],
  );

  const mapRegion = region ?? FALLBACK_REGION;

  return (
    <View style={styles.root}>
      <MapView
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        style={StyleSheet.absoluteFill}
        initialRegion={mapRegion}
        region={region ?? undefined}
        showsUserLocation={locStatus === 'granted'}
        showsMyLocationButton={false}
        toolbarEnabled={false}
      />

      <SafeAreaView
        style={styles.overlay}
        pointerEvents="box-none"
        edges={['top', 'bottom']}
      >
        <View style={styles.topBar}>
          <Pressable
            onPress={onToggleStatus}
            accessibilityRole="button"
            accessibilityLabel={isOnline ? 'Go offline' : 'Go online'}
            accessibilityHint={
              isOnline
                ? 'Stops accepting new ride requests'
                : 'Starts accepting new ride requests'
            }
            accessibilityState={{ busy, selected: isOnline }}
            hitSlop={6}
          >
            <Pill
              label={isOnline ? 'Online' : 'Offline'}
              variant={isOnline ? 'online' : 'offline'}
            />
          </Pressable>
          <View style={styles.spacer} />
          <Pressable
            onPress={() => navigation.navigate('History')}
            accessibilityRole="button"
            accessibilityLabel="View ride history"
            hitSlop={6}
          >
            <Pill label="History" />
          </Pressable>
        </View>

        <View style={styles.bottom}>
          <View style={styles.earningsCard}>
            <Pressable
              onPress={() => setEarningsExpanded((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={
                earningsExpanded ? 'Collapse earnings' : 'Expand earnings'
              }
              accessibilityState={{ expanded: earningsExpanded }}
              style={styles.earningsHeader}
            >
              <Micro color="secondary">Today</Micro>
              {/* The caret only restates the expanded state already announced
                  via accessibilityState; hide it so the row reads cleanly. */}
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {earningsExpanded ? (
                  <CaretDown size={16} color={colors.ink.secondary} />
                ) : (
                  <CaretUp size={16} color={colors.ink.secondary} />
                )}
              </View>
            </Pressable>
            <View style={styles.earningsAmountRow}>
              <Price
                accessibilityLabel={`Today's earnings rupees ${Math.floor(
                  (earnings?.todayPaise ?? 0) / 100,
                )}`}
              >{`₹${Math.floor((earnings?.todayPaise ?? 0) / 100)}`}</Price>
            </View>
            {earningsExpanded ? (
              <>
                <View style={styles.earningsMetrics}>
                  <Metric
                    label="Rides"
                    value={String(earnings?.todayRides ?? 0)}
                  />
                  <Metric label="Online" value="—" />
                </View>
                <Caption color="tertiary" style={styles.earningsHint}>
                  Online time coming soon
                </Caption>
              </>
            ) : null}
          </View>

          {error ? (
            <Caption color="danger" style={styles.error}>
              {error}
            </Caption>
          ) : locStatus === 'denied' ? (
            <Caption color="secondary" style={styles.error}>
              Enable location to find rides nearby.
            </Caption>
          ) : null}

          <Button
            label={isOnline ? 'Go offline' : 'Go online'}
            size="lg"
            fullWidth
            loading={busy}
            onPress={onToggleStatus}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

interface MetricProps {
  label: string;
  value: string;
}

function Metric({ label, value }: MetricProps): React.JSX.Element {
  return (
    <View style={styles.metric}>
      <Micro color="secondary">{label}</Micro>
      <Title style={styles.metricValue}>{value}</Title>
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
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  spacer: {
    flex: 1,
  },
  bottom: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  earningsCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    padding: spacing.base,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  earningsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  earningsAmountRow: {
    marginTop: spacing.xs,
  },
  earningsMetrics: {
    flexDirection: 'row',
    marginTop: spacing.md,
    gap: spacing['2xl'],
  },
  metric: {
    flexShrink: 0,
  },
  metricValue: {
    marginTop: spacing.xs,
  },
  error: {
    marginTop: spacing.xs,
  },
  earningsHint: {
    marginTop: spacing.sm,
  },
});

