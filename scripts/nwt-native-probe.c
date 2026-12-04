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

enum { DISCOVERY_PORT = 9011, TRANSPORT_PORT = 9012, PRESENCE_SIZE = 304 };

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

static int probe(int fd, ENetHost *host, const struct sockaddr_in *remote,
                 unsigned char *presence, unsigned seconds) {
    ENetAddress address = { .host = remote->sin_addr.s_addr, .port = TRANSPORT_PORT };
    ENetPeer *outgoing = NULL;
    bool discovery = false, connected = false, application = false;
    enet_uint32 start = enet_time_get(), next_query = 0;
    while (enet_time_get() - start < seconds * 1000u) {
        enet_uint32 elapsed = enet_time_get() - start;
        if (elapsed >= next_query) {
            if (!send_discovery(fd, remote, presence, 1)) { perror("sendto"); return 1; }
            next_query = elapsed + 30000;
        }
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
    printf("Observed: discovery=%d ENet=%d application_type_1000=%d\n",
           discovery, connected, application);
    return discovery && connected && application ? 0 : 2;
}

int main(int argc, char **argv) {
    if (argc != 3 && argc != 4) {
        fprintf(stderr, "Usage: %s LOCAL_IPV4 PEER_IPV4 [seconds: 5..600, default 90]\n", argv[0]);
        return 1;
    }
    char *end = NULL;
    long seconds = argc == 4 ? strtol(argv[3], &end, 10) : 90;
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
            status = probe(fd, host, &remote, presence, (unsigned)seconds);
            for (size_t i = 0; i < host->peerCount; ++i) {
                if (host->peers[i].state == ENET_PEER_STATE_CONNECTED)
                    enet_peer_disconnect_now(&host->peers[i], 0);
            }
            enet_host_destroy(host);
        }
    }
    if (fd >= 0) close(fd);
    enet_deinitialize();
    return status;
}
