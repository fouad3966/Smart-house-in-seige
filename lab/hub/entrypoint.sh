#!/bin/sh
# create the (shared!) device account, then start the broker
cp /mosquitto/config/mosquitto.conf /tmp/mosquitto.conf
touch /tmp/passwd && chmod 0700 /tmp/passwd
mosquitto_passwd -b /tmp/passwd home 'S3cretHome!'
chown mosquitto:mosquitto /tmp/passwd
sed -i 's#/mosquitto/config/passwd#/tmp/passwd#' /tmp/mosquitto.conf
exec mosquitto -c /tmp/mosquitto.conf
