/* Run against one classic Neiwangtong peer on a Linux LAN. Requires libenet 1.3. */
#define _DEFAULT_SOURCE
#include <arpa/inet.h>
#include <enet/enet.h>
#include <errno.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum { DISCOVERY_PORT = 9011, TRANSPORT_PORT = 9012, IPMSG_PORT = 2425, PRESENCE_SIZE = 304 };

static void put32(unsigned char *p, uint32_t value) {
    value = htonl(value);
    memcpy(p, &value, sizeof(value));
}

static uint32_t get32(const unsigned char *p) {
    uint32_t value;
    memcpy(&value, p, sizeof(value));
    return ntohl(value);
}

static bool get_broadcast(struct in_addr local, struct in_addr *broadcast) {
    struct ifaddrs *list;
    if (getifaddrs(&list) < 0) return false;
    bool found = false;
    for (const struct ifaddrs *it = list; it; it = it->ifa_next) {
        if (!it->ifa_addr || it->ifa_addr->sa_family != AF_INET ||
            !(it->ifa_flags & IFF_BROADCAST) || !it->ifa_broadaddr) continue;
        const struct sockaddr_in *addr = (const struct sockaddr_in *)it->ifa_addr;
        if (addr->sin_addr.s_addr != local.s_addr) continue;
        *broadcast = ((const struct sockaddr_in *)it->ifa_broadaddr)->sin_addr;
        found = broadcast->s_addr != INADDR_ANY;
        break;
    }
    freeifaddrs(list);
    return found;
}

static bool make_presence(unsigned char *p, struct in_addr broadcast) {
    unsigned char ids[32];
    FILE *random = fopen("/dev/urandom", "rb");
    if (!random) return false;
    size_t count = fread(ids, 1, sizeof(ids), random);
    fclose(random);
    if (count != sizeof(ids)) return false;
    for (size_t offset = 0; offset < sizeof(ids); offset += 16) {
        ids[offset + 6] = (ids[offset + 6] & 0x0f) | 0x40;
        ids[offset + 8] = (ids[offset + 8] & 0x3f) | 0x80;
    }

    /* Fixed fields observed in 3.4.3055 discovery. Both identifiers are our own. */
    static const char digits[] = "0123456789abcdef";
    put32(p, PRESENCE_SIZE);
    put32(p + 8, 1);
    put32(p + 12, 0x5fc1d8ec);
    memcpy(p + 20, &broadcast.s_addr, 4);
    const uint16_t ports[] = { htons(DISCOVERY_PORT), htons(TRANSPORT_PORT), htons(TRANSPORT_PORT) };
    memcpy(p + 24, ports, sizeof(ports));
    for (size_t i = 0; i < 16; ++i) {
        p[30 + 2 * i] = (unsigned char)digits[ids[i] >> 4];
        p[31 + 2 * i] = (unsigned char)digits[ids[i] & 15];
    }
    memcpy(p + 94, ids + 16, 16);
    put32(p + 160, 500);
    return true;
}

static bool send_discovery(int fd, const struct sockaddr_in *remote,
                           unsigned char *presence, uint32_t kind) {
    put32(presence + 4, kind);
    return sendto(fd, presence, PRESENCE_SIZE, 0, (const struct sockaddr *)remote,
                  sizeof(*remote)) == PRESENCE_SIZE;
}

struct paired_ipmsg {
    int fd;
    const char *version;
    char id[33];
    unsigned sequence;
    struct sockaddr_in remote;
    bool answered;
};

/* Only onboarding traffic for one fresh identity, shared with the 9011 packet. */
static bool send_ipmsg(struct paired_ipmsg *pair, unsigned mode) {
    static const char group_gbk[] = "\xc4\xda\xcd\xf8\xcd\xa8\xc1\xaa\xcf\xb5\xc8\xcb"; /* 内网通联系人 */
    char packet[256];
    int n = snprintf(packet, sizeof(packet), "%s:%u:teahouse:Tea-%.8s:%u:", pair->version,
                     ++pair->sequence, pair->id, mode);
    if (n < 0 || (size_t)n >= sizeof(packet)) return false;
    if (mode != 2) {
        int body = snprintf(packet + n, sizeof(packet) - (size_t)n, "Tea-%.8s%c%s%c%s",
                            pair->id, 0, group_gbk, 0, pair->id);
        if (body < 0 || (size_t)body >= sizeof(packet) - (size_t)n) return false;
        n += body;
    }
    size_t length = (size_t)n + 1;
    return sendto(pair->fd, packet, length, 0, (const struct sockaddr *)&pair->remote,
                  sizeof(pair->remote)) == (ssize_t)length;
}

static bool receive_ipmsg(struct paired_ipmsg *pair) {
    char packet[1024];
    struct sockaddr_in from;
    socklen_t address_size = sizeof(from);
    ssize_t n = recvfrom(pair->fd, packet, sizeof(packet) - 1, MSG_DONTWAIT, (struct sockaddr *)&from, &address_size);
    if (n < 0) return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR;
    if (from.sin_addr.s_addr != pair->remote.sin_addr.s_addr || from.sin_port != pair->remote.sin_port) return true;
    packet[n] = '\0';
    if (strncmp(packet, "1@shiyeline:", sizeof("1@shiyeline:") - 1) != 0) return true;
    const char *field = packet;
    for (int i = 0; i < 4; ++i) {
        field = strchr(field, ':');
        if (!field) return true;
        ++field;
    }
    if (strncmp(field, "1:", 2) == 0) return send_ipmsg(pair, 3);
    if (strncmp(field, "3:", 2) == 0 && !pair->answered) {
        pair->answered = true;
        puts("UDP 2425: vendor presence reply");
    }
    return true;
}

static int probe(int fd, ENetHost *host, const struct sockaddr_in *remote,
                 unsigned char *presence, unsigned seconds, struct paired_ipmsg *pair) {
    ENetAddress address = { .host = remote->sin_addr.s_addr, .port = TRANSPORT_PORT };
    ENetPeer *outgoing = NULL;
    bool discovery = false, connected = false, application = false;
    enet_uint32 start = enet_time_get(), next_query = 0;
    while (enet_time_get() - start < seconds * 1000u) {
        enet_uint32 elapsed = enet_time_get() - start;
        if (elapsed >= next_query) {
            if (!send_discovery(fd, remote, presence, 1)) { perror("sendto"); return 1; }
            if (pair->fd >= 0 && !send_ipmsg(pair, 1)) { perror("sendto UDP 2425"); return 1; }
            next_query = elapsed + 30000;
        }
        if (pair->fd >= 0 && !receive_ipmsg(pair)) { perror("UDP 2425"); return 1; }
        unsigned char data[PRESENCE_SIZE + 1];
        struct sockaddr_in from;
        socklen_t length = sizeof(from);
        ssize_t n = recvfrom(fd, data, sizeof(data), MSG_DONTWAIT, (struct sockaddr *)&from, &length);
        if (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) {
            perror("recvfrom"); return 1;
        }
        if (n == PRESENCE_SIZE && from.sin_addr.s_addr == address.host &&
            from.sin_port == remote->sin_port && get32(data) == PRESENCE_SIZE) {
            uint32_t kind = get32(data + 4);
            if (kind == 1 && !send_discovery(fd, remote, presence, 2)) { perror("sendto"); return 1; }
            if (kind == 2) {
                if (!discovery) puts("UDP 9011: discovery reply");
                discovery = true;
                if (!host->connectedPeers && !outgoing) outgoing = enet_host_connect(host, &address, 1, 0);
            }
        }

        ENetEvent event;
        int result = enet_host_service(host, &event, 25);
        if (result < 0) { fputs("ENet service error\n", stderr); return 1; }
        if (!result) continue;
        if (event.peer->address.host != address.host || event.peer->address.port != address.port) {
            if (event.type == ENET_EVENT_TYPE_RECEIVE) enet_packet_destroy(event.packet);
            enet_peer_disconnect_now(event.peer, 0);
            continue;
        }
        if (event.type == ENET_EVENT_TYPE_CONNECT) {
            puts("UDP 9012: ENet connected");
            connected = true;
            put32(presence + 4, 4);
            ENetPacket *hello = enet_packet_create(presence, PRESENCE_SIZE, ENET_PACKET_FLAG_RELIABLE);
            if (!hello) return 1;
            if (enet_peer_send(event.peer, 0, hello) < 0) { enet_packet_destroy(hello); return 1; }
        } else if (event.type == ENET_EVENT_TYPE_RECEIVE) {
            const ENetPacket *p = event.packet;
            if (p->dataLength >= 8 && p->dataLength == get32(p->data)) {
                uint32_t kind = get32(p->data + 4);
                printf("Application packet: type=%u bytes=%zu\n", (unsigned)kind, p->dataLength);
                if (event.channelID == 0 && kind == 1000) application = true;
            }
            enet_packet_destroy(event.packet);
        } else if (event.type == ENET_EVENT_TYPE_DISCONNECT && event.peer == outgoing) {
            outgoing = NULL;
        }
    }
    if (pair->fd >= 0) printf("Paired IP Messenger: version=%s reply=%d\n", pair->version, pair->answered);
    printf("Observed: discovery=%d ENet=%d application_type_1000=%d\n",
           discovery, connected, application);
    return discovery && connected && application ? 0 : 2;
}

int main(int argc, char **argv) {
    if (argc < 3 || argc > 5 || (argc == 5 && strcmp(argv[4], "ipmsg") && strcmp(argv[4], "shiyeline"))) {
        fprintf(stderr, "Usage: %s LOCAL_IPV4 PEER_IPV4 [seconds: 5..600, default 90] [ipmsg|shiyeline]\n", argv[0]);
        return 1;
    }
    char *end = NULL;
    long seconds = argc >= 4 ? strtol(argv[3], &end, 10) : 90;
    struct sockaddr_in local = { .sin_family = AF_INET, .sin_port = htons(DISCOVERY_PORT) };
    struct sockaddr_in remote = local;
    struct in_addr broadcast;
    if ((end && *end) || seconds < 5 || seconds > 600 ||
        inet_pton(AF_INET, argv[1], &local.sin_addr) != 1 ||
        inet_pton(AF_INET, argv[2], &remote.sin_addr) != 1 ||
        !get_broadcast(local.sin_addr, &broadcast)) {
        fputs("Supply the local LAN interface address, peer IPv4 and a valid duration.\n", stderr);
        return 1;
    }
    uint32_t peer = ntohl(remote.sin_addr.s_addr);
    if (!peer || peer >= 0xe0000000u || remote.sin_addr.s_addr == local.sin_addr.s_addr ||
        remote.sin_addr.s_addr == broadcast.s_addr) {
        fputs("Supply a single remote peer address.\n", stderr);
        return 1;
    }
    unsigned char presence[PRESENCE_SIZE] = {0};
    if (!make_presence(presence, broadcast) || enet_initialize() != 0) {
        fputs("Could not initialize the local identity or ENet.\n", stderr);
        return 1;
    }
    struct paired_ipmsg pair = { .fd = -1 };
    if (argc == 5) {
        struct sockaddr_in legacy = local;
        legacy.sin_port = htons(IPMSG_PORT);
        pair.fd = socket(AF_INET, SOCK_DGRAM, 0);
        if (pair.fd < 0 || bind(pair.fd, (struct sockaddr *)&legacy, sizeof(legacy)) < 0) {
            perror("bind UDP 2425");
            if (pair.fd >= 0) close(pair.fd);
            enet_deinitialize();
            return 1;
        }
        pair.version = !strcmp(argv[4], "ipmsg") ? "1" : "1@shiyeline";
        memcpy(pair.id, presence + 30, 32);
        pair.sequence = enet_time_get();
        pair.remote = remote;
        pair.remote.sin_port = htons(IPMSG_PORT);
    }
    int fd = socket(AF_INET, SOCK_DGRAM, 0), status = 1;
    if (fd < 0 || bind(fd, (struct sockaddr *)&local, sizeof(local)) < 0) {
        perror("bind UDP 9011");
    } else {
        ENetAddress address = { .host = local.sin_addr.s_addr, .port = TRANSPORT_PORT };
        ENetHost *host = enet_host_create(&address, 4, 1, 0, 0);
        if (!host) fputs("Could not bind ENet to UDP 9012.\n", stderr);
        else {
            setvbuf(stdout, NULL, _IOLBF, 0);
            printf("Independent test identity on %s, peer %s, %ld seconds\n", argv[1], argv[2], seconds);
            status = probe(fd, host, &remote, presence, (unsigned)seconds, &pair);
            if (pair.fd >= 0) send_ipmsg(&pair, 2);
            for (size_t i = 0; i < host->peerCount; ++i) {
                if (host->peers[i].state == ENET_PEER_STATE_CONNECTED)
                    enet_peer_disconnect_now(&host->peers[i], 0);
            }
            enet_host_destroy(host);
        }
    }
    if (fd >= 0) close(fd);
    if (pair.fd >= 0) close(pair.fd);
    enet_deinitialize();
    return status;
}
