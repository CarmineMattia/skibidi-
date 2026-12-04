import FontAwesome from '@expo/vector-icons/FontAwesome';
import { BottomTabBar } from '@react-navigation/bottom-tabs';
import { Tabs } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';
import { useHydrated, useViewportWidth } from '@/lib/hooks/useHydrated';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/stores/AuthContext';

// You can explore the built-in icon families and icons on the web at https://icons.expo.fyi/
function TabBarIcon(props: {
  readonly name: React.ComponentProps<typeof FontAwesome>['name'];
  readonly color: string;
  readonly size?: number;
}) {
  const { size = 28, ...rest } = props;
  return <FontAwesome size={size} style={{ marginBottom: -3 }} {...rest} />;
}

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const { userRole, isAuthenticated } = useAuth();
  // Larghezza 0 fino al mount, come nell'HTML statico (evita React #418).
  const width = useViewportWidth();
  const hydrated = useHydrated();
  const viewportWidth = width;
  const effectiveWidth = Math.min(width, viewportWidth);
  const compactTabBar = effectiveWidth < 400;
  const tabIconSize = compactTabBar ? 22 : 28;
  const isWebDesktop = Platform.OS === 'web' && effectiveWidth >= 768;
  const palette = Colors[colorScheme ?? 'light'];
  const tabBarStyle = {
    backgroundColor: '#fff9f1',
    borderTopColor: 'rgba(141, 23, 30, 0.12)',
    borderTopWidth: 1,
    height: compactTabBar ? 56 : 64,
    paddingBottom: compactTabBar ? 4 : 8,
    paddingTop: 4,
  } as const;

  // Role-based tab visibility
  // Non loggato / Cliente: Home + Menu + Accedi|Profilo
  // Admin: Home + Dashboard + Menu + Kitchen + Orders + Account
  const isWeb = Platform.OS === 'web';
  const showAdminDashboard = userRole === 'admin';
  const showKitchen = userRole === 'admin';
  const showOrders = userRole === 'admin' || userRole === 'customer';
  const showAccount = true;

  return (
    <Tabs
      tabBar={(props) => {
        // On the desktop landing screen the bottom bar is hidden (the page has its
        // own header nav). Returning null removes the bar for that route, so
        // navigating to a regular tab mounts a fresh bar instead of leaving a stuck
        // `display: none` that React Native Web does not reliably reset.
        const focused = props.state.routes[props.state.index];
        if (isWebDesktop && focused.name === 'pizzeria') return null;
        return <BottomTabBar {...props} />;
      }}
      screenOptions={{
        // BottomTabBar sceglie la posizione delle etichette dalla larghezza: fissarla
        // fino al mount tiene l'HTML del client uguale a quello statico.
        tabBarLabelPosition: hydrated ? undefined : 'below-icon',
        tabBarActiveTintColor: palette.tint,
        tabBarInactiveTintColor: palette.tabIconDefault,
        tabBarLabelStyle: { fontSize: compactTabBar ? 10 : 12, fontWeight: '600' },
        tabBarItemStyle: compactTabBar ? { paddingVertical: 4 } : undefined,
        tabBarStyle,
        // App-like look also on web: no top browser-like header.
        headerShown: false,
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <TabBarIcon name="home" color={color} size={tabIconSize} />,
          href: isWeb ? null : '/(tabs)',
        }}
      />
      <Tabs.Screen
        name="pizzeria"
        options={{
          title: 'Pizzeria',
          tabBarIcon: ({ color }) => <TabBarIcon name="home" color={color} size={tabIconSize} />,
          href: isWeb ? '/pizzeria' : null,
        }}
      />
      <Tabs.Screen
        name="admin-dashboard"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color }) => <TabBarIcon name="line-chart" color={color} size={tabIconSize} />,
          href: showAdminDashboard ? '/(tabs)/admin-dashboard' : null,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: 'Menu',
          tabBarIcon: ({ color }) => <TabBarIcon name="shopping-cart" color={color} size={tabIconSize} />,
          headerShown: false,
        }}
      />
      <Tabs.Screen
        name="kitchen"
        options={{
          title: 'Cucina',
          tabBarIcon: ({ color }) => <TabBarIcon name="cutlery" color={color} size={tabIconSize} />,
          headerShown: false,
          href: showKitchen ? '/(tabs)/kitchen' : null,
        }}
      />
      <Tabs.Screen
        name="two"
        options={{
          title: 'Ordini',
          tabBarIcon: ({ color }) => <TabBarIcon name="list" color={color} size={tabIconSize} />,
          href: showOrders ? '/(tabs)/two' : null,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          // Login solo Google: da non loggato la voce porta al login Google.
          // Dopo il mount, come nell'HTML statico (sessione letta solo nel browser).
          title: hydrated && isAuthenticated ? 'Profilo' : 'Accedi',
          tabBarIcon: ({ color }) => (
            <TabBarIcon name={hydrated && isAuthenticated ? 'user' : 'google'} color={color} size={tabIconSize} />
          ),
          href: showAccount ? '/(tabs)/account' : null,
        }}
      />
      <Tabs.Screen
        name="order-tracking"
        options={{
          href: null,
        }}
      />
    </Tabs>
  );
}
