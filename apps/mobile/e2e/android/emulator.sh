#!/bin/bash
# Starts an Android 16 phone with a 120 Hz screen on GitHub's Linux machines and waits until it is up.
set -euo pipefail

export ANDROID_AVD_HOME="$HOME/.android/avd"
PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
# For the steps after this one.
echo "$ANDROID_HOME/platform-tools" >> "$GITHUB_PATH"
IMAGE='system-images;android-36;google_apis;x86_64'
mkdir -p "$ANDROID_AVD_HOME"

# Without this the machine's processor may not be used directly, and the phone takes an hour to start.
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules > /dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm

(yes || true) | sdkmanager --licenses > /dev/null
sdkmanager --install emulator platform-tools "$IMAGE" > /dev/null
echo no | avdmanager create avd --force -n phone -k "$IMAGE" -d pixel_6 > /dev/null

# As few pixels as go, because the graphics chip is played by the processor: 360 by 800 dp, as on a phone.
CONFIG="$ANDROID_AVD_HOME/phone.avd/config.ini"
set_to() { sed -i "/^$1 *=/d" "$CONFIG"; echo "$1=$2" >> "$CONFIG"; }
set_to hw.lcd.width 360
set_to hw.lcd.height 800
set_to hw.lcd.density 160
set_to hw.lcd.vsync 120
set_to hw.ramSize 4096
set_to hw.cpu.ncore 4
set_to hw.keyboard yes
set_to disk.dataPartition.size 6G

nohup emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -camera-back none -camera-front none > "$RUNNER_TEMP/emulator.log" 2>&1 &
timeout 120 adb wait-for-device || { tail -40 "$RUNNER_TEMP/emulator.log"; exit 1; }
timeout 300 adb shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done'
# Reading the finger or a page keeps no screen on, and a dark one locks itself.
adb shell svc power stayon true
adb shell input keyevent 82
adb shell dumpsys display | grep -oE 'refreshRate=?[ 0-9.]+|fps=[0-9.]+' | sort | uniq -c | sort -rn | head -5
echo "Android $(adb shell getprop ro.build.version.release) is up, for $(adb shell getprop ro.product.cpu.abilist)"
