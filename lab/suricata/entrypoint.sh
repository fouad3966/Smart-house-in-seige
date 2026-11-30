#!/bin/bash
# Suricata NIDS on the smart-home bridge br-iot  +  automated response (IPS).
#
#   IDS mode : Suricata sniffs br-iot (AF_PACKET, like a SPAN/TAP port) and raises alerts.
#   IPS mode : responder.py turns each attack alert into a firewall DROP rule on the
#              home gateway (iptables DOCKER-USER chain) -> the attacker is cut off within ~0.3 s.
#              (= "Suricata + active response", the same pattern as Suricata+fail2ban / a SOAR playbook)
#
#   rules/ips.rules shows the equivalent *inline* ruleset (action "drop") for a gateway
#   where Suricata runs with NFQUEUE / AF_PACKET-IPS.
# The mode is read from /shared/ips_mode ("on"/"off"), written by the presentation server.
set -u
LAB=/etc/suricata/lab
mkdir -p $LAB /var/run/suricata /shared
cp /etc/suricata/suricata.yaml /etc/suricata/lab.yaml
sed -i "s#^default-rule-path:.*#default-rule-path: $LAB#" /etc/suricata/lab.yaml
sed -i 's#^  - suricata.rules#  - active.rules#' /etc/suricata/lab.yaml
sed 's/\r$//' /rules-src/ids.rules > $LAB/active.rules
echo off > /shared/ips_mode

# clean any NFQUEUE leftovers from older lab versions
while iptables -D DOCKER-USER -i br-iot -o br-iot -j NFQUEUE --queue-num 0 --queue-bypass 2>/dev/null; do :; done

until [ -e /sys/class/net/br-iot ]; do echo "[lab] waiting for br-iot"; sleep 1; done
rm -f /var/log/suricata/eve.json
echo "[lab] Suricata IDS on br-iot with $(grep -c '^alert' $LAB/active.rules) rules"
suricata -c /etc/suricata/lab.yaml --af-packet=br-iot -k none \
  --set af-packet.0.interface=br-iot --set unix-command.enabled=yes \
  --set "vars.address-groups.HOME_NET=[172.30.0.0/24]" &
SPID=$!
python3 -u /responder.py &
RPID=$!
trap 'kill $SPID $RPID 2>/dev/null; python3 /responder.py --flush; exit 0' TERM INT
wait $SPID
