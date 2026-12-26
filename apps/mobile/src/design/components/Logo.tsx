import { Image } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import logo from '../../../assets/images/logo.png';

/** The app's logo. What stands beside or under it says what it is, so a screen reader skips it. */
export function Logo({ size = 'avatarSm' }: { size?: 'avatarSm' | 'avatarLg' }) {
  return <Image source={logo} style={styles.logo(size)} accessible={false} aria-hidden />;
}

const styles = StyleSheet.create((theme) => ({
  logo: (size: 'avatarSm' | 'avatarLg') => ({
    width: theme.size[size],
    height: theme.size[size],
  }),
}));
