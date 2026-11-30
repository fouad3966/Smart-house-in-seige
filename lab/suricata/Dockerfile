# pinned: the slides, rules and entrypoint were written and tested against Suricata 8.0.8
FROM jasonish/suricata:8.0.8
RUN dnf -y install iptables-nft procps-ng && dnf clean all
COPY entrypoint.sh /lab-entrypoint.sh
COPY responder.py /responder.py
RUN sed -i 's/\r$//' /lab-entrypoint.sh && chmod +x /lab-entrypoint.sh
ENTRYPOINT ["/lab-entrypoint.sh"]
