// Themes must be registered before any screen module calls StyleSheet.create.
import './src/design/unistyles';
import './src/data/appearance';
// Before the pages: an error in one of them is noted too.
import './src/features/problems/start';
import 'expo-router/entry';
