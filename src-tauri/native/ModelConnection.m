// Use the SDK's native libproc layouts. Look only at the already owned
// worker's socket descriptors, never a machine-wide TCP table.
#include <arpa/inet.h>
#include <libproc.h>
#include <netinet/tcp.h>
#include <sys/proc_info.h>
#include <sys/socket.h>

static int established(int fd) {
    struct tcp_connection_info info = {0};
    socklen_t length = sizeof(info);
    return getsockopt(fd, IPPROTO_TCP, TCP_CONNECTION_INFO, &info, &length) == 0 &&
           length == sizeof(info) && info.tcpi_state == TSI_S_ESTABLISHED;
}

static int endpoint(int fd, int peer, struct sockaddr_in *address) {
    socklen_t length = sizeof(*address);
    int result = peer ? getpeername(fd, (struct sockaddr *)address, &length)
                      : getsockname(fd, (struct sockaddr *)address, &length);
    return result == 0 && length == sizeof(*address) && address->sin_family == AF_INET &&
           address->sin_addr.s_addr == htonl(INADDR_LOOPBACK) && address->sin_port;
}

static int matches(pid_t pid, int fd, const struct sockaddr_in *client,
                   const struct sockaddr_in *listener, uint64_t *generation) {
    struct socket_fdinfo info = {0};
    if (proc_pidfdinfo(pid, fd, PROC_PIDFDSOCKETINFO, &info, sizeof(info)) != sizeof(info) ||
        info.psi.soi_kind != SOCKINFO_TCP || info.psi.soi_family != AF_INET ||
        info.psi.soi_protocol != IPPROTO_TCP || info.psi.soi_type != SOCK_STREAM) {
        return 0;
    }
    const struct tcp_sockinfo *tcp = &info.psi.soi_proto.pri_tcp;
    const struct in_sockinfo *in = &tcp->tcpsi_ini;
    *generation = in->insi_gencnt;
    return tcp->tcpsi_state == TSI_S_ESTABLISHED && (in->insi_vflag & INI_IPV4) &&
           in->insi_lport == client->sin_port && in->insi_fport == listener->sin_port &&
           in->insi_laddr.ina_46.i46a_addr4.s_addr == client->sin_addr.s_addr &&
           in->insi_faddr.ina_46.i46a_addr4.s_addr == listener->sin_addr.s_addr;
}

int farfold_owned_model_connection(pid_t pid, int accepted) {
    struct sockaddr_in client = {0}, listener = {0};
    if (pid <= 0 || !endpoint(accepted, 1, &client) || !endpoint(accepted, 0, &listener) ||
        !established(accepted)) {
        return 0;
    }
    struct proc_fdinfo fds[4096];
    int size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds, sizeof(fds));
    if (size <= 0 || size >= (int)sizeof(fds) || size % sizeof(*fds)) return 0;
    for (size_t i = 0; i < size / sizeof(*fds); ++i) {
        if (fds[i].proc_fdtype != PROX_FDTYPE_SOCKET) continue;
        uint64_t first = 0, second = 0;
        int fd = fds[i].proc_fd;
        if (matches(pid, fd, &client, &listener, &first)) {
            return matches(pid, fd, &client, &listener, &second) && first == second &&
                   established(accepted);
        }
    }
    return 0;
}
