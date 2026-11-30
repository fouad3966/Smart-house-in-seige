FROM jasonish/suricata:latest
RUN dnf -y install iptables-nft procps-ng && dnf clean all
COPY entrypoint.sh /lab-entrypoint.sh
COPY responder.py /responder.py
RUN sed -i 's/\r$//' /lab-entrypoint.sh && chmod +x /lab-entrypoint.sh
ENTRYPOINT ["/lab-entrypoint.sh"]
