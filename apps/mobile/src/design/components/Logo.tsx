import { Image } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import logo from '../../../assets/images/logo.png';

/** The app's logo in small, to stand beside its name. The name says it, so a screen reader skips this. */
export function Logo() {
  return <Image source={logo} style={styles.logo} accessible={false} aria-hidden />;
}

const styles = StyleSheet.create((theme) => ({
  logo: { width: theme.size.avatarSm, height: theme.size.avatarSm },
}));
